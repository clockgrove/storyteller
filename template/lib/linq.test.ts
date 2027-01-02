import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { linqChannel } from "eve/channels/linq";

import { linqEvents, linqHands, type LinqPlace } from "./linq.ts";

test("Linq gets a picture in the same message as its words, a clip as a voice memo, and a tapback on the player's message", async (t) => {
  // Linq's API as its own SDK calls it, both from eve's adapter and from here.
  const calls: { call: string; body: string }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    calls.push({ call: `${request.method} ${request.url!.replace(/^.*?\/(?=chats|attachments|messages|upload)/, "")}`, body });
    const answer = request.url!.endsWith("/attachments")
      ? { attachment_id: `att-${calls.length}`, upload_url: `${url}/upload/${calls.length}`, http_method: "PUT", required_headers: { "content-type": JSON.parse(body).content_type }, download_url: "", expires_at: "" }
      : { chat_id: "chat-1", message: { id: "sent-1" } };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.LINQ_API_V3_BASE_URL = url;
  t.after(() => {
    delete process.env.LINQ_API_V3_BASE_URL;
    server.close();
  });

  const credentials = { apiKey: async () => "key" };
  let adapter: any;
  linqChannel({ credentials, baseURL: url, events: linqEvents(credentials), adapter: (linq) => (adapter = linq) });
  const id = "linq:chat-1:dm";
  const place: LinqPlace = { thread: { id, adapter, post: (message) => adapter.postMessage(id, message) }, state: { latestMessageId: "theirs-1" } };
  const hands = linqHands(credentials, place);

  await hands.post("One line.\n\nAnother.", { bytes: new TextEncoder().encode("PNG"), type: "image/png", alt: "A hut.", name: "place.png" });
  const [picture, upload, message] = calls.splice(0);
  assert.deepEqual(JSON.parse(picture!.body), { filename: "place.png", content_type: "image/png", size_bytes: 3 });
  assert.equal(upload!.body, "PNG");
  assert.equal(message!.call, "POST chats/chat-1/messages");
  assert.deepEqual(JSON.parse(message!.body).message.parts, [{ type: "text", value: "One line.\n\nAnother." }, { type: "media", attachment_id: "att-1" }]);

  await hands.voice!({ bytes: new TextEncoder().encode("MP3"), type: "audio/mpeg", name: "place.mp3", transcript: "Wind." });
  assert.deepEqual(calls.map(({ call }) => call), [
    "POST attachments", "PUT upload/1", "POST chats/chat-1/voicememo",
    "POST attachments", "PUT upload/4", "POST chats/chat-1/messages",
  ]);
  assert.deepEqual(JSON.parse(calls[3]!.body), { filename: "place-transcript.txt", content_type: "text/plain", size_bytes: 5 });
  assert.equal(calls[4]!.body, "Wind.");
  assert.deepEqual(JSON.parse(calls[5]!.body).message.parts, [{ type: "media", attachment_id: "att-4" }]);
  assert.deepEqual([calls[1]!.body, JSON.parse(calls[2]!.body)], ["MP3", { attachment_id: "att-1" }]);

  calls.length = 0;
  await hands.react!();
  assert.deepEqual(calls.map(({ call, body }) => [call, JSON.parse(body)]), [["POST messages/theirs-1/reactions", { operation: "add", type: "like" }]]);
});
