import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { table, type Store } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import { liveWorld, type LiveWorld } from "./fake-live-world.ts";
import { from, savedState, slack } from "./fake-world.ts";

let world: LiveWorld;
beforeEach(async () => void (world = await liveWorld()));
afterEach(() => world.close());

const message = (turn: number) => from(slack("CY"), turn);
const player = (store?: Store) => table(() => ({ url: world.url, live: true, store }), savedState());
const steps = (answer: Json) => answer.steps as Json[];
const waiting = { tool: "play_act", what: "pending", reason: "Dawn is still a way off." } as const;
const moves = () => world.calls.filter(call => call.name === "play_act").map(call => call.arguments);

async function start(store?: Store) {
  const seat = player(store);
  await seat.start(message(0));
  world.next.push(waiting, { ...waiting, retry: "next.retry", reason: "The sun is rising." });
  const reply = await seat.act([{ do: "wait" }, { do: "go north" }], message(1));
  return { seat, reply, token: world.guests[0]!.token };
}

test("the repeat tells the player it is still under way and the next message collects the result first", async () => {
  const { seat, reply, token } = await start();
  const [progress] = steps(reply);
  assert.deepEqual(reply.notDone, ["go north"]);
  assert.equal(progress!.pending, "wait");
  assert.equal(progress!.reason, "The sun is rising.");
  assert.match(String(progress!.note), /still under way/);
  assert.doesNotMatch(JSON.stringify(reply), /retry|refused|"did"|result-lost|unreachable|did not answer/);
  assert.equal(typeof moves()[0]!.key, "string");
  assert.deepEqual(moves().slice(1), [{ token, retry: "eyJ.retry" }]);
  world.calls.length = 0;
  const next = await seat.act([{ do: "go north" }], message(2));
  assert.equal(steps(next)[0]!.did, "wait");
  assert.deepEqual(next.notDone, ["go north"]);
  assert.deepEqual(world.calls.map(call => call.name), ["play_act"]);
  assert.deepEqual(moves(), [{ token, retry: "next.retry" }]);
  assert.equal(steps(await seat.act([{ do: "go north" }], message(3)))[0]!.did, "go north");
});

test("a still pending turn blocks new keys but allows a look", async () => {
  const { seat, token } = await start();
  world.calls.length = 0;
  world.next.push(waiting, waiting);
  const again = await seat.act([{ do: "wait" }], message(2));
  assert.equal(steps(again)[0]!.reason, waiting.reason);
  assert.deepEqual(again.notDone, ["wait"]);
  const view = await seat.call("look", {}, message(2));
  assert.equal((view.now as Json).place, "Market square");
  assert.equal(steps(view)[0]!.pending, "wait");
  const seen = await seat.act([{ do: "look around" }, { do: "go north" }], message(3));
  assert.equal(steps(seen)[1]!.place, "Market square");
  assert.deepEqual(seen.notDone, ["go north"]);
  assert.deepEqual(moves(), [{ token, retry: "next.retry" }, { token, retry: "eyJ.retry" }]);
});

test("a forgotten retry looks before any new act", async () => {
  const { seat, token } = await start();
  world.calls.length = 0;
  world.next.push({ tool: "play_act", what: "forget" });
  const answer = await seat.act([{ do: "go north" }], message(2));
  assert.equal(steps(answer)[0]!.error, "result-lost");
  assert.deepEqual(world.calls.slice(0, 2).map(call => call.name), ["play_act", "play_look"]);
  assert.deepEqual(moves(), [{ token, retry: "next.retry" }]);
  assert.equal((answer.now as Json).place, "Market square");
  assert.equal(steps(await seat.act([{ do: "go north" }], message(3)))[0]!.did, "go north");
});

test("a restart collects the sealed retry on chat and settlement clears it", async () => {
  const entries = new Map<string, string>();
  const store: Store = { get: async key => entries.get(key), set: async (key, value) => void entries.set(key, value) };
  const { token } = await start(store);
  assert.doesNotMatch([...entries.values()].join(), /next\.retry/);
  world.calls.length = 0;
  assert.equal(steps(await player(store).news(message(2)))[0]!.did, "wait");
  await player(store).news(message(3));
  assert.deepEqual(moves(), [{ token, retry: "next.retry" }]);
  assert.doesNotMatch([...entries.values()].join(), /pendingAct/);
});

test("a guest the world has forgotten starts again without the old retry", async () => {
  const { seat } = await start();
  world.guests.length = 0;
  world.calls.length = 0;
  assert.equal(steps(await seat.news(message(2)))[0]!.error, "guest-gone");
  await seat.start(message(3));
  await seat.news(message(4));
  assert.equal(moves().length, 1);
  assert.equal(world.guests.length, 1);
});

test("a dropped follow-up keeps the retry instead of issuing another key", async () => {
  const { seat, token } = await start();
  world.calls.length = 0;
  world.next.push({ tool: "play_act", what: "lose-answer" });
  const answer = await seat.act([{ do: "wait" }], message(2));
  assert.equal(steps(answer)[0]!.pending, "wait");
  assert.equal(steps(await seat.news(message(3)))[0]!.did, "wait");
  assert.deepEqual(moves(), Array(2).fill({ token, retry: "next.retry" }));
});

test("confirming a new game discards a still pending turn", async () => {
  const seat = table(() => ({ url: world.url }), savedState());
  await seat.start(message(0));
  world.next.push(waiting, waiting, waiting, waiting);
  await seat.act([{ do: "wait" }], message(1));
  assert.equal((await seat.start(message(2))).error, "confirm-first");
  await seat.start(message(3));
  assert.equal(world.guests.length, 2);
  assert.equal(moves().length, 4);
  world.calls.length = 0;
  await seat.news(message(4));
  assert.deepEqual(world.calls.map(call => call.name), ["play_look"]);
  assert.equal(world.calls[0]!.arguments.token, world.guests[1]!.token);
});

test("rate limits on the repeat and the next message preserve the same retry", async () => {
  const seat = player();
  await seat.start(message(0));
  const limited = { tool: "play_act", what: "limited" } as const;
  world.next.push(waiting, limited, limited);
  for (const turn of [1, 2]) {
    const [step] = steps(await seat.act([{ do: "wait" }], message(turn)));
    assert.equal(step!.pending, "wait");
    assert.equal(step!.reason, waiting.reason);
    assert.equal(step!.refused, undefined);
  }
  assert.equal(steps(await seat.news(message(3)))[0]!.did, "wait");
  assert.deepEqual(moves().slice(1), Array(3).fill({ token: world.guests[0]!.token, retry: "eyJ.retry" }));
});

test("an invalid retry recovers by looking before acting", async () => {
  const { seat } = await start();
  world.calls.length = 0;
  world.next.push({ tool: "play_act", what: "expired" });
  const answer = await seat.act([{ do: "wait" }], message(2));
  assert.equal(steps(answer)[0]!.error, "result-lost");
  assert.deepEqual(world.calls.slice(0, 2).map(call => call.name), ["play_act", "play_look"]);
  assert.equal(moves().length, 1);
  assert.equal(steps(await seat.act([{ do: "go north" }], message(3)))[0]!.did, "go north");
});

test("questions run after checking a pending or settled turn", async () => {
  const { seat } = await start();
  world.next.push(waiting);
  for (const turn of [2, 3]) {
    world.calls.length = 0;
    const answer = await seat.call("hint", {}, message(turn));
    assert.equal(steps(answer.earlier as Json)[0]![turn === 2 ? "pending" : "did"], "wait");
    assert.equal(world.calls[0]!.name, "play_act");
    assert.equal(world.calls.at(-1)!.name, "play_hint");
    assert.equal(moves().length, 1);
  }
});
