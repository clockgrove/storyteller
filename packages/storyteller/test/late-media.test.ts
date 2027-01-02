import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";

import { deliver } from "../extension/lib/media.ts";
import { sealTicket, type Ticket } from "../extension/lib/ticket.ts";
import * as media from "../extension/lib/turn-media.ts";
import { prepared, PLACE, TURN, UNPAINTED } from "./world-media.ts";

const turn = "turn-" + "a1".repeat(16);
const radio = "b2".repeat(32);
const scope = { tenantId: "tenant", worldId: "cave", timelineId: "timeline", spaceId: "space" };
const answer = {
  gameId: "cave", guestId: "visitor", turn: 1, outcome: "playing", score: 0, maximumScore: 1,
  sounds: [], people: [], light: "daylight", inventory: [],
  look: { ok: true, spaceId: "space", name: "hall", description: "A hall.", exits: [], entities: [] },
};

// Exercise the real SDK and delivery with a scripted world and a clock that also drives request timeouts.
function delayed(t: TestContext, form = "pictures", id = turn) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const timer = new AbortController();
    setTimeout(() => timer.abort(), ms);
    return timer.signal;
  });
  const messages: string[][] = [];
  const requests: unknown[] = [];
  const errors: string[] = [];
  t.mock.method(console, "error", (line: string) => errors.push(line));
  const work: Promise<unknown>[] = [];
  const state = { ready: false, unavailable: false, painted: false, endOnPost: false };
  const game = { mcp: "https://world.test/mcp", gameId: "cave", token: t.name };
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    if (url.pathname.endsWith("/guest")) return Response.json({ scope });
    const { turnMedia, clip } = JSON.parse(String(init.body));
    requests.push([Date.now(), url.pathname, turnMedia, clip]);
    if (init.signal?.aborted) throw init.signal.reason;
    const content = state.ready ? prepared(form, answer) : [];
    if (clip && state.unavailable) return Response.json({ version: 1, content: [{ type: "text", text: "Unavailable" }] });
    if (turnMedia === "painting") return Response.json({ version: 1, answer, content: state.painted ? prepared("painting", answer) : UNPAINTED });
    return Response.json({ version: 1, ...(!clip && { answer }), ...(!state.ready && { clip: id }), content });
  });
  async function send(text: string, picture: Ticket["picture"] = form === "pictures" ? "pictures" : null) {
    const secret = "test";
    const ticket = sealTicket({
      thread: t.name, game, picture, react: false, sending: [], found: null,
      voiced: form === "radio", clip: form === "sound" ? { asked: false } : null,
    }, secret);
    let posted = false;
    const delivery = deliver({ text, ticket, secret }, {
      post: async (words, image) => {
        posted = true;
        if (state.endOnPost) media.endCollection(game.token);
        messages.push(image ? [words, image.alt] : [words]);
      },
      voice: async audio => messages.push([Buffer.from(audio.bytes).toString()]),
    }, job => work.push(job));
    await flush();
    const immediate = posted;
    if (!immediate) {
      state.ready = true;
      await advance();
    }
    assert.ok(immediate, "words must arrive before the first poll");
    await delivery;
  }
  async function advance(count = 1) {
    for (let i = 0; i < count; i++) {
      t.mock.timers.tick(1500);
      await flush();
    }
  }
  return { state, messages, requests, errors, send, advance, finish: () => Promise.all(work) };
}

const drawing = "A drawing of the hall.";
const route = "/v1/runtime/visitors/turn";

test("drawing delivery includes ready images and follows words for delayed images", async t => {
  const w = delayed(t);
  w.state.ready = true;
  await w.send("First");
  w.state.ready = false;
  await w.send("Second");
  assert.deepEqual(w.messages, [["First", drawing], ["Second"]]);
  w.state.ready = true;
  await w.advance();
  await w.finish();
  assert.deepEqual(w.messages, [["First", drawing], ["Second"], ["", drawing]]);
});

test("place sound survives the initial request timeout", async t => {
  const w = delayed(t, "sound");
  await w.send("Listen");
  await w.advance(11);
  w.state.ready = true;
  await w.advance();
  await w.finish();
  assert.deepEqual(w.messages, [["Listen"], [PLACE]]);
});

test("original handle is the only follow-up request", async t => {
  const w = delayed(t);
  await w.send("Here");
  w.state.ready = true;
  await w.advance();
  await w.finish();
  assert.deepEqual(w.requests, [[0, route, "pictures", undefined], [1500, route, "radio", turn]]);
});

test("newer reply suppresses a pending text drawing", async t => {
  const w = delayed(t);
  await w.send("Here");
  await w.send("There", null);
  w.state.ready = true;
  await w.advance();
  await w.finish();
  assert.deepEqual(w.messages, [["Here"], ["There"]]);
});

for (const reason of ["unavailable", "expired", "ended"]) {
  test("terminal collection logs once when " + reason, async t => {
    const w = delayed(t);
    await w.send("Private words");
    w.state.unavailable = reason === "unavailable";
    await w.advance();
    if (reason === "ended") media.endCollection(t.name);
    await w.advance(120);
    await w.finish();
    assert.equal(w.requests.length, reason === "expired" ? 120 : 2);
    assert.deepEqual(w.errors, ["The storyteller could not collect pending turn media."]);
    assert.deepEqual(w.messages, [["Private words"]]);
  });
}

test("terminal collection never starts if the game ends during posting", async t => {
  const w = delayed(t);
  w.state.endOnPost = true;
  await w.send("Last words");
  await w.advance();
  await w.finish();
  assert.deepEqual(w.requests, [[0, route, "pictures", undefined]]);
  assert.deepEqual(w.messages, [["Last words"]]);
  assert.deepEqual(w.errors, ["The storyteller could not collect pending turn media."]);
});

test("painting fallback delivers one delayed drawing or one painting", async t => {
  const w = delayed(t);
  await w.send("Look", "painting");
  await w.advance(11);
  w.state.ready = true;
  await w.advance();
  await w.finish();
  w.state.painted = true;
  await w.send("Again", "painting");
  await w.finish();
  assert.deepEqual(w.messages, [["Look"], ["", drawing], ["Again"], ["Made by AI.", "Made by AI. A painting of the hall."]]);
});

for (const id of [turn, radio]) {
  test("radio handles keep " + id, async t => {
    const w = delayed(t, "radio", id);
    await w.send("Play");
    w.state.ready = true;
    await w.advance();
    await w.finish();
    assert.deepEqual(w.requests.at(-1), [1500, route, "radio", id]);
    assert.deepEqual(w.messages, [["Play"], [TURN]]);
  });
}

test("world pace leaves words immediate and spaces retries", async t => {
  const w = delayed(t, "sound");
  await w.send("Listen");
  assert.deepEqual(w.messages, [["Listen"]]);
  await w.advance(2);
  w.state.ready = true;
  await w.advance();
  await w.finish();
  assert.deepEqual(w.requests, [[0, route, "sound", undefined], ...[1500, 3000, 4500].map(ms => [ms, route, "radio", turn])]);
});
