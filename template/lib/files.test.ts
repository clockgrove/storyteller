import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import { FILES_ATTRIBUTE } from "@clockgrove/storyteller/media";

import { linqHands, takeFiles, type LinqPlace } from "./linq.ts";
import { screen } from "./screen.ts";

let tools = ["look", "act", "game_media"];
let down = false;
/** Each call to Linq's API and to its file store. */
const calls: string[] = [];
/** A world's list of tools, and Linq's API as its own SDK calls it. */
const server = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const send = (value: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
  if (request.url === "/mcp") {
    if (down) return void request.socket.destroy();
    const { id, method, params } = body ? JSON.parse(body) : {};
    if (id === undefined) return void response.writeHead(request.method === "POST" ? 202 : 405).end();
    return void send({ jsonrpc: "2.0", id, result: method === "initialize"
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "world", version: "1" } }
      : { tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })) } });
  }
  calls.push(`${request.method} ${request.url!.replace(/^.*?\/(?=attachments|stored)/, "")}`);
  if (request.url === "/stored/att-1") return void response.writeHead(200).end("JPEG");
  if (request.method === "DELETE") return void response.writeHead(204).end();
  send({ id: "att-1", filename: "a.jpg", content_type: "image/jpeg", size_bytes: 4, status: "complete", created_at: "", download_url: `${url}/stored/att-1` });
});
let url: string;
let files: typeof import("./files.ts");
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, { LINQ_API_V3_BASE_URL: url, WORLD_URL: `${url}/mcp`, STORYTELLER_SECRET: "a secret of the owner's own" });
  files = await import("./files.ts");
});
after(() => (server.closeAllConnections(), server.close()));

const auth = { principalId: "linq:+15551234567", attributes: { service: "iMessage" } };
const file = (type: string, name = "a.jpg", ref = "att-1") => ({ ref, type, name, size: 4 });

test("a message's words go on with a note of its photo, and the file goes along sealed", async () => {
  const screened = await files.screenWithFiles(auth, "leave this by the door", [file("image/jpeg")]);
  assert.ok(screened.stopped === null);
  assert.equal(screened.text, "leave this by the door\n\n[They sent a photo with this message.]");
  const { [FILES_ATTRIBUTE as "service"]: sealed, ...others } = screened.auth.attributes;
  assert.deepEqual(others, auth.attributes);
  assert.ok(sealed && !sealed.includes("att-1"));

  const alone = await files.screenWithFiles(auth, "", [file("image/heic", "IMG_1.HEIC"), file("video/quicktime", "IMG_1.MOV"), file("audio/x-m4a", "memo.m4a")]);
  assert.equal(alone.stopped === null && alone.text, "[They sent a photo and a voice memo with this message.]", "a Live Photo is one photo");
  assert.deepEqual(await files.screenWithFiles(auth, "go north", []), { stopped: null, text: "go north", auth });
  assert.match((await files.screenWithFiles(auth, "4242424242424242", [file("image/jpeg")])).stopped ?? "", /card number/);
  assert.equal((await files.screenWithFiles(auth, "", [file("application/pdf", "a.pdf")])).stopped, files.OTHER_FILES);
});

test("a world that takes no files still turns them away as before, words and all", async (t) => {
  t.after(() => {
    tools = ["look", "act", "game_media"];
    process.env.STORYTELLER_SECRET = "a secret of the owner's own";
  });
  const today = screen("", 1);
  assert.match(today!, /photos/);
  tools = ["look", "act"];
  assert.deepEqual(await files.screenWithFiles(auth, "leave this here", [file("image/jpeg")]), { stopped: today });
  tools = ["look", "act", "game_media"];
  process.env.STORYTELLER_SECRET = "";
  assert.deepEqual(await files.screenWithFiles(auth, "leave this here", [file("image/jpeg")]), { stopped: today }, "nor without a secret to seal them with");
});

test("while the world can't be asked, the words and the photo go on to the turn", async (t) => {
  t.after(() => void (down = false));
  down = true;
  const screened = await files.screenWithFiles(auth, "leave this here", [file("image/jpeg")]);
  assert.ok(screened.stopped === null);
  assert.equal(screened.text, "leave this here\n\n[They sent a photo with this message.]");
  assert.ok(FILES_ATTRIBUTE in screened.auth.attributes);
});

test("Linq's files come off the message, and are fetched and deleted at Linq by their ids", async () => {
  const media = { type: "media", id: "att-1", filename: "a.jpg", mime_type: "image/jpeg", size_bytes: 4, url: "https://cdn.linqapp.com/a.jpg" };
  const message = { text: "for the wall\n[media attachment: a.jpg]", attachments: [{}] as unknown[], raw: { parts: [{ type: "text", value: "for the wall" }, media] } };
  assert.deepEqual(takeFiles(message), [file("image/jpeg")]);
  assert.deepEqual([message.text, message.attachments], ["for the wall", []]);
  const words = { text: "go north", attachments: [], raw: { parts: [{ type: "text", value: "go north" }] } };
  assert.deepEqual([takeFiles(words), words.text], [[], "go north"]);
  assert.equal(takeFiles({ text: "", attachments: [{}], raw: {} }).length, 1, "a file Linq didn't describe still came");

  const hands = linqHands({ apiKey: "key" }, { thread: null, state: {} } as LinqPlace).files!;
  assert.equal(Buffer.from(await hands.open("att-1")).toString(), "JPEG");
  await hands.forget("att-1");
  assert.deepEqual(calls, ["GET attachments/att-1", "GET stored/att-1", "DELETE attachments/att-1"]);
});
