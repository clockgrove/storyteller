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
  assert.deepEqual(world.calls[0]?.arguments, { action: { kind: "pickup", objectId: "yard.rock" }, gameId: annGame!.gameId, token: annGame!.token });
  // Under another secret the token won't open, so there is no game to play.
  const other = await table(() => ({ url: world.url, store, secret: "another secret entirely" }), savedState()).act([{ do: "wait" }], from(ann, 3));
  assert.equal(other.error, "no-game");
});

test("a store that can't be reached is told without its words, and the game waits there", async () => {
  const store: Store = { get: async () => { throw new Error("redis://user:pw@host refused key storyteller:game:x"); }, set: async () => {} };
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

test("the extension takes a store only with a secret, and needs neither", () => {
  const { store } = mapStore();
  const mount = extension as unknown as (config: object) => unknown;
  assert.throws(() => mount({ url: "https://world.example/mcp", store }), /secret/);
  assert.throws(() => mount({ url: "https://world.example/mcp", store, secret: "short" }), /secret/);
  assert.doesNotThrow(() => mount({ url: "https://world.example/mcp", store, secret: SECRET }));
  assert.doesNotThrow(() => mount({ url: "https://world.example/mcp" }));
});
