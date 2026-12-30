import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";

import { deliver } from "../extension/lib/media.ts";
import { sealTicket } from "../extension/lib/ticket.ts";
import { prepared, TURN } from "./world-media.ts";

const first = "a".repeat(64);
const second = "b".repeat(64);
const scope = { tenantId: "tenant", worldId: "cave", timelineId: "timeline", spaceId: "space" };
const answer = {
  gameId: "cave", guestId: "visitor", turn: 1, outcome: "playing", score: 0, maximumScore: 1,
  sounds: [], people: [], light: "daylight", inventory: [],
  look: { ok: true, spaceId: "space", name: "hall", description: "A hall.", exits: [], entities: [] },
};

function world(t: TestContext, ready: number, throttle = false) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const requests: [number, string][] = [];
  const messages: string[] = [];
  const work: Promise<unknown>[] = [];
  let current = first;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    if (url.pathname.endsWith("/guest")) return Response.json({ scope });
    const { clip, turnMedia } = JSON.parse(String(init.body));
    assert.equal(turnMedia, "radio");
    if (!clip) return Response.json({ version: 1, answer, clip: current, content: [] });
    requests.push([Date.now(), clip]);
    if (throttle && requests.length === 1) {
      return Response.json({ error: "busy" }, { status: 429, headers: { "Retry-After": "6" } });
    }
    if (Date.now() < ready) return Response.json({ version: 1, clip, content: [{ type: "text", text: "pending" }] });
    if (ready === 0) return Response.json({ error: "unavailable" }, { status: 404 });
    return Response.json({ version: 1, content: prepared("radio", answer) });
  });

  async function send(text: string, id = first) {
    current = id;
    const secret = "test";
    const ticket = sealTicket({
      thread: t.name, game: { mcp: "https://world.test/mcp", gameId: "cave", token: "guest" },
      picture: null, react: false, clip: null, voiced: true, sending: [], found: null,
    }, secret);
    await deliver({ text, secret, ticket }, {
      post: async words => messages.push(words),
      voice: async clip => messages.push(Buffer.from(clip.bytes).toString()),
    }, job => work.push(job));
    await flush();
  }

  async function advance(ms: number) {
    for (let elapsed = 0; elapsed < ms; elapsed += 1_500) {
      t.mock.timers.tick(1_500);
      await flush();
    }
  }
  return { requests, messages, send, advance, work };
}

test("delayed radio reaches voice after 30 seconds without a second message", async t => {
  const w = world(t, 30_000);
  await w.send("Words");
  await w.advance(28_500);
  assert.deepEqual(w.messages, ["Words"]);
  assert.equal(w.requests.length, 19);
  await w.advance(1_500);
  await Promise.all(w.work);
  assert.deepEqual(w.messages, ["Words", TURN]);
  assert.deepEqual(w.requests, Array.from({ length: 20 }, (_, i) => [(i + 1) * 1_500, first]));
});

test("deadline stops pending reads at three minutes", async t => {
  const w = world(t, Infinity);
  await w.send("Words");
  await w.advance(180_000);
  await Promise.all(w.work);
  assert.equal(w.requests.length, 119);
  assert.deepEqual(w.requests.at(-1), [178_500, first]);
  assert.deepEqual(w.messages, ["Words"]);
});

test("a refusal ends collection immediately", async t => {
  const refused = world(t, 0);
  await refused.send("Again");
  await refused.advance(6_000);
  await Promise.all(refused.work);
  assert.deepEqual(refused.requests, [[1_500, first]]);
  assert.deepEqual(refused.messages, ["Again"]);
});

test("overlapping turns post immediately, share the request pace and send each clip once", async t => {
  const w = world(t, 4_500);
  await w.send("One");
  await w.send("Repeat");
  await w.send("Two", second);
  assert.deepEqual(w.messages, ["One", "Repeat", "Two"]);
  await w.advance(6_000);
  await w.send("Repeat again");
  await w.advance(3_000);
  await Promise.all(w.work);
  assert.deepEqual(w.requests, [[1_500, first], [3_000, second], [4_500, first], [6_000, second]]);
  assert.deepEqual(w.messages, ["One", "Repeat", "Two", TURN, TURN, "Repeat again"]);
});

test("overlapping collections respect the world's Retry-After", async t => {
  const w = world(t, 1_500, true);
  await w.send("One");
  await w.send("Two", second);
  await w.advance(9_000);
  await Promise.all(w.work);
  assert.deepEqual(w.requests, [[1_500, first], [7_500, first], [9_000, second]]);
  assert.deepEqual(w.messages, ["One", "Two", TURN, TURN]);
});
