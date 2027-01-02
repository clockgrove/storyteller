import assert from "node:assert/strict";
import { test } from "node:test";

import { callFor, readPlace, showPlace } from "../extension/lib/live-view.ts";
import { newKnown } from "../extension/lib/view.ts";

const look = {
  things: [{ id: "private.drum", name: "drum" }],
  inventory: ["private.lamp"],
  people: [{ id: "private.guest", name: "Kit" }],
  residents: [{ id: "private.resident", name: "Lee" }],
};
const known = { ...newKnown(), names: { "private.lamp": "lantern" } };

test("Both offer lists name things, people and untargeted actions without changing fields", () => {
  const offers = [
    { kind: "light", target: "private.lamp", fuel: 2 },
    { kind: "tap", thingId: "private.drum", beat: 1 },
    { kind: "tap", thingId: "private.drum", beat: 2 },
    { kind: "greet", personId: "private.resident" },
    { kind: "wave", target: "private.guest" },
    { kind: "hum", style: "soft" },
    { kind: "touch", target: "private.drum" },
    { kind: "use", toolId: "private.lamp", targetId: "private.drum", use: "private.operation" },
    { kind: "observe", personaId: "private.guest" },
    { kind: "put", objectId: "private.lamp", containerId: "private.drum" },
  ];
  for (const key of ["act", "inputs"]) {
    const { scene } = readPlace(look, { [key]: offers }, known, null);
    const shown = showPlace(scene, known, true);
    const labels = ["light lantern", "tap drum 1", "tap drum 2", "greet Lee", "wave Kit", "hum", "touch drum",
      "use lantern drum", "observe Kit", "put lantern drum"];
    for (const [index, { kind, ...args }] of offers.entries()) {
      const label = labels[index]!;
      assert.ok((shown.canDo as string[]).includes(label), label);
      assert.deepEqual(callFor(scene, label), { kind, args });
    }
    assert.doesNotMatch(JSON.stringify(shown), /private\./);
  }
});

test("Filled words stay solely on request and hidden targets never become labels", () => {
  const { scene } = readPlace(look, { act: [
    { kind: "attempt", text: "count slowly" },
    { kind: "chant", target: "private.drum", text: "Be still" },
    { kind: "fasten", target: "private.drum", word: "softly" },
    { kind: "tap", target: "private.missing" },
    { kind: "listen" },
  ] }, known, null);
  const shown = showPlace(scene, known, true);
  assert.deepEqual(shown.onlyOnRequest, ["try: count slowly", "chant drum: Be still", "fasten drum: softly"]);
  assert.deepEqual(shown.canDo, ["listen", "talk to Lee"]);
  assert.doesNotMatch(JSON.stringify(shown), /private\./);
  assert.deepEqual(callFor(scene, "chant drum: Be still"), { kind: "chant", args: { target: "private.drum", text: "Be still" } });
  assert.equal(callFor(scene, "chant drum: be still"), null);
});

test("Place choices precede games and endings come last even with numbered games", () => {
  const { scene } = readPlace({}, { act: [
    { kind: "game-agree", gameId: "private.one" },
    { kind: "game-join", gameId: "private.one" },
    { kind: "game-give-up", gameId: "private.one" },
    { kind: "game-agree", gameId: "private.two" },
    { kind: "search" }, { kind: "go", exit: "east" },
  ] }, newKnown(), null);
  assert.deepEqual(showPlace(scene, newKnown(), true).canDo,
    ["search", "go east", "join game", "give up game", "agree to end game 1", "agree to end game 2"]);
});
