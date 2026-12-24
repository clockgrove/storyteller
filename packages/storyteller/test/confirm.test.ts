import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { table } from "../extension/lib/table.ts";
import { fakeWorld, from, savedState, slack, type FakeWorld } from "./fake-world.ts";

let world: FakeWorld;
before(async () => void (world = await fakeWorld()));
after(() => world.close());

test("a confirmation counts only from the person who was asked", async () => {
  const players = table(() => ({ url: world.url }), savedState());
  const [ann, bo] = [slack("ANN"), slack("BO")];
  const started = () => world.calls.filter((call) => call.name === "start_game").length;
  await players.start(from(ann, 0));
  await players.start(from(bo, 1));
  assert.equal(started(), 2);

  // Ann asks to start over and is asked first. Bo's "yes" in the next message is about Bo's own game.
  assert.equal((await players.start(from(ann, 2))).error, "confirm-first");
  assert.equal((await players.start(from(bo, 3))).error, "confirm-first", "Bo was never asked, so Bo is asked now");
  assert.equal(started(), 2, "nobody's game was replaced");
  // Bo's message came between, so Ann's next "yes" is not an answer to the question: she is asked again.
  assert.equal((await players.start(from(ann, 4))).error, "confirm-first");
  assert.equal(started(), 2);
  // Ann's own very next message confirms.
  assert.equal((await players.start(from(ann, 5))).error, undefined);
  assert.equal(started(), 3);
});

test("a yes in a turn that someone else's message joined confirms nothing", async () => {
  const players = table(() => ({ url: world.url }), savedState());
  const [ann, bo] = [slack("ANN"), slack("BO")];
  await players.start(from(ann, 0));
  const before = world.games.length;
  assert.equal((await players.start(from(ann, 1))).error, "confirm-first");
  assert.equal((await players.start(from(ann, 2, "chat-1", [bo]))).error, "confirm-first", "Bo's words were in this turn");
  assert.equal(world.games.length, before);
  assert.equal((await players.start(from(ann, 3))).error, undefined);
  assert.equal(world.games.length, before + 1);
});
