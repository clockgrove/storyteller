import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import extension from "../extension/extension.ts";
import { table, type Store } from "../extension/lib/table.ts";
import { fakeWorld, from, savedState, slack, type FakeWorld } from "./fake-world.ts";

let world: FakeWorld;
before(async () => void (world = await fakeWorld()));
after(() => world.close());

const SECRET = "a secret of the owner's own";
const mapStore = () => {
  const entries = new Map<string, string>();
  const store: Store = { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) };
  return { entries, store };
};

test("with the owner's store, each person's game lives there, its token sealed, and nothing of it in the chat", async () => {
  const { entries, store } = mapStore();
  const saved = savedState();
  const [ann, bo] = [slack("ANN"), slack("BO")];
  const players = table(() => ({ url: world.url, store, secret: SECRET }), saved);
  await players.start(from(ann, 0));
  await players.start(from(bo, 1));
  const [annGame] = world.games.slice(-2);
  assert.deepEqual(saved.kept.seats, {}, "the conversation keeps no game");
  assert.equal(entries.size, 2, "one entry per person");
  for (const [key, value] of entries) {
    for (const { token } of world.games) assert.ok(!value.includes(token) && !key.includes(token), "no token in the clear");
    assert.doesNotMatch(key + value, /slack:T01/, "and no sender");
    assert.match(value, /"token":"v1\./);
  }
  // A later process with nothing in memory plays on from the store.
  world.calls.length = 0;
  await table(() => ({ url: world.url, store, secret: SECRET }), savedState()).act([{ do: "take rock" }], from(ann, 2));
  assert.deepEqual(world.calls.map(call => call.name), ["play_look", "play_act"]);
  const { key, ...args } = world.calls[1]!.arguments;
  assert.equal(typeof key, "string");
  assert.deepEqual(args, { action: { kind: "attempt", text: "take rock" }, token: annGame!.token });
  // Under another secret the seat is another key, so there is no game to play, and the old record stays as it was.
  const before = new Map(entries);
  const rotated = table(() => ({ url: world.url, store, secret: "another secret entirely" }), savedState());
  assert.equal((await rotated.act([{ do: "wait" }], from(ann, 3))).error, "not-in-yet");
  for (const [key, value] of before) assert.equal(entries.get(key), value);
  // A record whose token won't open is told as such, and kept until the player starts anew.
  const [annKey, annValue] = [...entries].find(([, value]) => value.includes(annGame!.gameId))!;
  entries.set(annKey, annValue.replace(/"token":"v1\.[^".]*/, '"token":"v1.AAAAAAAAAAAAAAAA'));
  const altered = new Map(entries);
  assert.equal((await players.act([{ do: "wait" }], from(ann, 4))).error, "game-unreadable");
  assert.equal((await players.call("look", {}, from(ann, 5))).error, "game-unreadable");
  assert.deepEqual(entries, altered, "the locked record is not overwritten");
  const nowhere = table(() => ({ url: "http://127.0.0.1:1/mcp", store, secret: SECRET }), savedState());
  assert.equal((await nowhere.start(from(ann, 6))).error, "world-unreachable");
  assert.deepEqual(entries, altered, "nor by a new game that could not start");
  assert.equal((await players.start(from(ann, 6))).error, undefined, "a new game replaces it");
  assert.equal((await players.act([{ do: "take rock" }], from(ann, 7))).error, undefined);
});

test("a save that fails after the world was called says it may have happened", async () => {
  const { entries, store } = mapStore();
  const players = table(() => ({ url: world.url, store, secret: SECRET }), savedState());
  const ann = slack("ANN");
  await players.start(from(ann, 0));
  assert.equal(entries.size, 1);
  const failing: Store = { get: store.get, set: async () => { throw new Error("full"); } };
  const told = await table(() => ({ url: world.url, store: failing, secret: SECRET }), savedState()).act([{ do: "take rock" }], from(ann, 1));
  assert.equal(told.error, "store-unwritable");
  assert.match(String(told.reason), /may or may not/);
});

test("a store that can't be reached is told without its words, and the game waits there", async () => {
  const store: Store = { get: async () => { throw new Error("redis://user:pw@db refused key storyteller:game:x"); }, set: async () => {} };
  const told = await table(() => ({ url: world.url, store, secret: SECRET }), savedState()).start(from(slack("ANN"), 0));
  assert.equal(told.error, "store-unreachable");
  assert.doesNotMatch(JSON.stringify(told), /redis|pw@|storyteller:game/);
});

test("solo play in the browser needs no store and no secret", async () => {
  const saved = savedState();
  const players = table(() => ({ url: world.url }), saved);
  const player = { authenticator: "access-code", principalId: "browser-1" };
  const opened = await players.start(from(player, 0));
  assert.equal(opened.error, undefined);
  assert.equal(Object.keys(saved.kept.seats).length, 1);
  assert.equal((await players.act([{ do: "take rock" }], from(player, 1))).error, undefined);
});

test("a store without a usable secret leaves the game in the chat", async t => {
  const { store, entries } = mapStore();
  const warnings = t.mock.method(console, "warn", () => {});
  const mount = extension as unknown as (config: object) => unknown;
  const player = slack("ANN");
  for (const secret of [undefined, "short"]) {
    mount({ url: world.url, store, secret });
    const saved = savedState();
    const players = table(() => extension.config, saved);
    assert.equal((await players.start(from(player, 0))).error, undefined);
    assert.equal(Object.keys(saved.kept.seats).length, 1);
    assert.equal((await players.act([{ do: "take rock" }], from(player, 1))).error, undefined);
    assert.equal(entries.size, 0);
  }
  mount({ url: world.url, store, secret: SECRET });
  assert.equal(extension.config.store, store);
  mount({ url: world.url });
  assert.equal(warnings.mock.callCount(), 2);
  for (const call of warnings.mock.calls) assert.match(String(call.arguments[0]), /STORYTELLER_SECRET.*16 characters.*store/);
});
