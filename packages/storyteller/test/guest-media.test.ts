import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { jwtVerify, SignJWT } from "jose";

import { DEFAULT_CARD } from "../extension/lib/card.ts";
import { deliver, FILES_ATTRIBUTE, noticeIn, sealFiles, ticketIn, type Upload } from "../extension/lib/media.ts";
import { table } from "../extension/lib/table.ts";
import { toModelOutput } from "../extension/lib/ticket.ts";
import type { Json } from "../extension/lib/world.ts";
import { savedState, texter, from } from "./fake-world.ts";
import { world } from "./local-world.ts";

/** Loopback desk. The real world verifies its receipts and signs its own requests. */
async function deskFor(t: TestContext) {
  const desk = generateKeyPairSync("ed25519");
  const worldKey = generateKeyPairSync("ed25519");
  const files = new Map<string, Buffer>();
  const calls: string[] = [];
  const turns: Json[] = [];
  const server = createServer(async (req, res) => {
    const path = req.url!;
    const send = (body: Json) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const { payload } = await jwtVerify(req.headers.authorization!.slice(7), worldKey.publicKey, { audience: "clockgrove-media-desk" });
    calls.push(path);
    if (path === "/budget") return send({ spent: false });
    if (path === "/intake") {
      const item = randomUUID();
      const { kind, keep, iss, sub } = payload;
      files.set(item, bytes);
      const receipt = await new SignJWT({ item, kind, keep, words: "Red sails." })
        .setProtectedHeader({ alg: "EdDSA", typ: "media-receipt+jwt" })
        .setIssuer("clockgrove-media-desk").setAudience(iss!).setSubject(sub!).setIssuedAt().setExpirationTime("3m").sign(desk.privateKey);
      return send({ status: "passed", item, receipt });
    }
    if (path === "/file") return res.writeHead(200, { "content-type": "image/jpeg" }).end(files.get(String(payload.item)));
    if (path === "/erase") return send({ erased: files.delete(String(payload.item)) });
    turns.push(JSON.parse(bytes.toString()));
    if (path === "/paintings" || path === "/pictures") {
      return send({ painted: true, madeBy: "ai", type: "image/jpeg", image: "YQ==", alt: "Made by AI. The hall." });
    }
    return send({ type: "audio/mpeg", sent: true, madeBy: "ai", label: "Made by AI.", audio: "Yg==",
      transcript: [{ start: 0, end: 1, speaker: "Ada", words: "Wind." }] });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return { url, files, calls, turns, env: {
    MEDIA_DESK: JSON.stringify({ url, publicKey: desk.publicKey.export({ format: "jwk" }) }),
    MEDIA_DESK_SIGNING_JWK: JSON.stringify(worldKey.privateKey.export({ format: "jwk" })),
  } };
}

test("local guests get only their turn and control files and sound in private worlds and towns", async t => {
  const desk = await deskFor(t);
  const { url } = await world(t, async () => new Response(), false, desk.env);
  const secret = "a secret of the owner's own";
  const cards = { phone: { ...DEFAULT_CARD, media: { pictures: true, sound: true }, files: true } };
  for (const live of [false, true]) {
    const player = table(() => ({ url, live, desk: desk.url, secret, cards }), savedState());
    let n = 0;
    const ctx = (upload?: Upload) => ({
      ...from({ ...texter("+15551234567"), attributes: upload ? { [FILES_ATTRIBUTE]: sealFiles([upload], secret) } : {} }, ++n),
      conversation: { channel: { kind: "channel:phone" } },
    });
    const posted: string[] = [];
    const reply = async (answer: Json) => {
      assert.doesNotMatch(JSON.stringify(toModelOutput(answer)), /private-ref|private-bytes|https?:|mediaPass|storyteller_files/);
      const work: Promise<unknown>[] = [];
      posted.length = 0;
      await deliver({ text: "Words", secret, ticket: ticketIn(answer) }, {
        post: async (words, picture) => posted.push(picture ? Buffer.from(picture.bytes).toString() : words),
        voice: async clip => posted.push(clip.name),
        files: { open: async () => Buffer.from("private-bytes"), forget: async () => {} },
      }, promise => work.push(promise));
      await Promise.all(work);
    };
    const start = await player.start(ctx());
    assert.equal(start.place, "Lighthouse hall");
    await reply(start);
    assert.deepEqual(posted, ["Words", "a"], desk.calls.join());
    await reply(await player.media(ctx(), { pictures: "off", sound: "on", play: true }));
    assert.ok(posted.includes("place.mp3"));
    await reply(await player.act([{ do: "go north" }], ctx()));
    assert.deepEqual(posted, ["Words", "turn.mp3"]);
    assert.doesNotMatch(JSON.stringify(desk.turns), /token|invitation|howTo|undoId|private-ref/);
    await player.media(ctx(), { sound: "off" });
    const notice = await player.news(ctx({ kind: "photo", ref: "private-ref" }));
    assert.match(noticeIn(notice) ?? "", /who will see it[^]*checked first/);
    assert.equal(desk.files.size, 0);
    await reply(await player.photos(ctx(), { agree: true }));
    assert.match(posted.join(), /passed the check/);
    const left = await player.act([{ do: "leave your photo here" }], ctx());
    assert.deepEqual((left.steps as Json[]).map(step => step.did), ["leave your photo here", "drop your photo"]);
    await player.media(ctx(), { pictures: "on" });
    const found = await player.act([{ do: "view or play photograph" }], ctx());
    assert.match(JSON.stringify(found.steps), /Red sails/);
    await reply(found);
    assert.deepEqual(posted, ["private-bytes"]);
    assert.match(String((await player.photos(ctx(), { remove: "photograph" })).files), /deleted for good/);
    assert.equal(desk.files.size, 0);
  }
});
