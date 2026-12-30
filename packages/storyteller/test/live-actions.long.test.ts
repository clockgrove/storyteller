import assert from "node:assert/strict";
import { test } from "node:test";

import { newThread, type Slot } from "../extension/lib/game.ts";
import { callFor, readPlace } from "../extension/lib/live-view.ts";
import { actLive, enter, news } from "../extension/lib/live.ts";
import { newKnown } from "../extension/lib/view.ts";
import type { Json } from "../extension/lib/world.ts";
import { missingPostgres, world } from "./local-world.ts";

function guest(): Slot {
  let thread = newThread();
  return { get: () => thread, update(change) { thread = change(thread); } };
}

test("a named guest sees a gesture when another guest emotes to them", {
  skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed",
}, async (t) => {
  const { url } = await world(t, async () => new Response());
  const observer = guest();
  const actor = guest();
  await enter(url, observer);
  await enter(url, actor);
  const target = actor.get().scene?.people.find(person => person.id === observer.get().game?.guestId);
  assert.ok(target);
  await actLive(url, actor, [{ do: `emote to ${target.name}: waves` }]);
  const { since } = await news(url, observer);
  const sender = observer.get().scene?.people.find(person => person.id === actor.get().game?.guestId);
  assert.ok(sender);
  assert.deepEqual((since as Json[]).filter(item => item.who === sender.name), [{ who: sender.name, does: "waves" }]);
});

test("only say, whisper and talk look up a recipient", () => {
  const { scene } = readPlace({
    people: [{ id: "guest", name: "Bo" }], residents: [{ id: "resident", name: "Ann" }],
  }, { act: [{ kind: "say" }, { kind: "whisper", personId: "guest" }, { kind: "emote" }, { kind: "attempt" }] }, newKnown(), null);

  assert.deepEqual(callFor(scene, "Try to climb the lamp"), { kind: "attempt", args: { text: "climb the lamp" } });
  assert.deepEqual(callFor(scene, "try to Bo"), { kind: "attempt", args: { text: "Bo" } });
  assert.deepEqual(callFor(scene, "emote to Pat", "waves"), { kind: "emote", args: { text: "waves" } });
  assert.deepEqual(callFor(scene, "say to Bo: Hi"), { kind: "say", args: { text: "Hi" } });
  assert.deepEqual(callFor(scene, "whisper to Bo: Hi"), { kind: "whisper", args: { personId: "guest", text: "Hi" } });
  assert.deepEqual(callFor(scene, "talk to Ann: Hi"), { kind: "talk", args: { personId: "resident", text: "Hi" } });
  assert.deepEqual(callFor(scene, "say to Pat: Hi"), { notInSight: "Pat" });
});
