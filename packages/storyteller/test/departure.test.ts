import assert from "node:assert/strict";
import { test } from "node:test";

import { leftBehind, readPlace } from "../extension/lib/live-view.ts";
import { newKnown } from "../extension/lib/view.ts";
import { table } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import { fakeCave } from "./fake-cave.ts";
import { from, savedState, texter } from "./fake-world.ts";

test("each move reports what stayed at its own departure, even after a second move", async t => {
  const cave = await fakeCave();
  t.after(() => cave.close());
  const players = table(() => ({ url: cave.url }), savedState());
  const sender = texter("+15555550123");
  await players.start(from(sender, 0));
  const result = await players.act(["light lantern", "go mouth", "go stairs"].map(doIt => ({ do: doIt })), from(sender, 1));
  const [light, first, second] = result.steps as Json[];
  assert.equal(light.did, "light lantern");
  assert.deepEqual(first.leftBehind, { place: "hut", things: ["lantern"] });
  assert.deepEqual(first.carrying, []);
  assert.equal(second.place, "stairs");
  assert.equal(second.leftBehind, undefined);
});

test("a request in the previous act still matters when leaving without using the item", async t => {
  const cave = await fakeCave();
  t.after(() => cave.close());
  const players = table(() => ({ url: cave.url }), savedState());
  const sender = texter("+15555550123");
  await players.start(from(sender, 0));
  await players.act([{ do: "examine lantern" }], from(sender, 1));
  const result = await players.act([{ do: "go mouth" }], from(sender, 2));
  assert.deepEqual((result.steps as Json[])[0].leftBehind, { place: "hut", things: ["lantern"] });
});

test("inventory-only arrivals and same-named items are matched by world id", () => {
  const known = { ...newKnown(), found: { placeId: "a", items: { hidden: "coin" } } };
  const before = readPlace({
    place: { id: "a", name: "Hall" }, light: "dark", inventory: ["key"],
    things: [{ id: "key", name: "key" }, { id: "one", name: "lamp", description: "Tin." },
      { id: "two", name: "lamp", description: "Brass." }],
  }, {}, known, null);
  before.scene.darkFloor = [{ id: "hidden", name: "coin" }];
  const after = readPlace({ place: { id: "b", name: "Yard" }, inventory: ["key", "one"] }, {}, before.known, null);
  assert.deepEqual(leftBehind(before.scene, before.known, after.scene, new Set(["one", "two"])), { place: "Hall", things: ["coin", "lamp (Brass)"] });
  assert.equal(leftBehind(before.scene, before.known, before.scene, new Set(["two"])), undefined);
});
