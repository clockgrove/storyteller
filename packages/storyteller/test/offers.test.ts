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

test("Public choices distinguish offers without revealing private fields", () => {
  const act = [
    { kind: "vote", proposalId: "private.vote", choice: "yes" },
    { kind: "vote", proposalId: "private.vote", choice: "no" },
    { kind: "unfasten", exit: "north" }, { kind: "unfasten", exit: "south" },
    { kind: "teach", knowHow: "private.skill", to: "private.guest" },
    { kind: "teach", knowHow: "private.skill", to: "private.resident" },
    { kind: "pour", objectId: "private.lamp", into: "private.drum" },
    { kind: "use", toolId: "private.lamp", targetId: "private.drum", use: "open" },
    { kind: "use", toolId: "private.lamp", targetId: "private.drum", use: "strike" },
  ];
  const { scene } = readPlace(look, { act }, known, null);
  const labels = ["vote yes", "vote no", "unfasten north", "unfasten south", "teach to Kit", "teach to Lee",
    "pour lantern into drum", "use lantern to open drum", "use lantern to strike drum"];
  assert.deepEqual(showPlace(scene, known, true).canDo, [...labels, "talk to Lee"]);
  for (const [index, { kind, ...args }] of act.entries()) {
    assert.deepEqual(callFor(scene, labels[index]!), { kind, args });
  }
});

test("Unfinished forms require the missing choices before dispatch", () => {
  const gameId = "private.game";
  const inputs = [
    { kind: "show" }, { kind: "pass" }, { kind: "go" }, { kind: "vote", proposalId: "private.vote" },
    { kind: "game-account", gameId }, { kind: "game-choose", gameId, round: 2 },
    { kind: "write", objectId: "private.drum" },
  ];
  const { scene } = readPlace(look, { inputs }, known, null);
  for (const { kind } of inputs) {
    assert.deepEqual(callFor(scene, kind === "write" ? "write drum" : kind),
      ["game-account", "game-choose", "write"].includes(kind) ? { wordless: true } : { unclear: true });
  }
  const shown = showPlace(scene, known, true);
  assert.doesNotMatch(JSON.stringify(shown), /private\./);
  for (const label of ["show drum to Kit", "pass drum to Kit", "vote no", "write drum: <text>",
    "game-choose: <option>", "game-account: <answers>", "go <direction>"]) {
    assert.ok((shown.canDo as string[]).includes(label), label);
  }
  for (const kind of ["show", "pass"]) {
    assert.deepEqual(callFor(scene, kind + " drum to Kit"), { kind, args: { pieceId: "private.drum", personId: "private.guest" } });
  }
  assert.deepEqual(callFor(scene, "vote no"), { kind: "vote", args: { proposalId: "private.vote", choice: "no" } });
  assert.deepEqual(callFor(scene, "write drum: hello"), { kind: "write", args: { objectId: "private.drum", text: "hello" } });
  assert.deepEqual(callFor(scene, "game-choose: blue"), { kind: "game-choose", args: { gameId, round: 2, option: "blue" } });
  const blank = readPlace(look, { inputs: [{ kind: "write" }, { kind: "show", personId: "private.guest" }] }, known, null);
  assert.deepEqual(callFor(blank.scene, "write drum: hello"), { kind: "write", args: { target: "private.drum", text: "hello" } });
  assert.equal(callFor(blank.scene, "show drum to Lee"), null);
  const answers = [{ answer: "blue", citation: "my notes" }];
  assert.deepEqual(callFor(scene, "game-account: " + JSON.stringify(answers)), { kind: "game-account", args: { gameId, answers } });
  assert.deepEqual(callFor(scene, "game-account: nonsense"), { unclear: true });
  assert.deepEqual(callFor(scene, "write drum: <text>"), { wordless: true });
});

const found = { ...newKnown(), found: { placeId: "room", items: { "private.stone": "stone" } } };
const dark = { place: { id: "room" } };

test("Ready pickup replaces the name form for a single find", () => {
  const args = { thingId: "private.stone", act: "pickup" };
  const { scene } = readPlace(dark, { act: [{ kind: "carry", ...args }], inputs: [{ kind: "carry" }] }, found, null);
  assert.deepEqual(showPlace(scene, found, true).canDo, ["take stone"]);
  assert.deepEqual(callFor(scene, "take stone"), { kind: "carry", args });
});

test("General actions name discoveries in the dark", () => {
  const { scene } = readPlace(dark, { act: [{ kind: "light", target: "private.stone" }] }, found, null);
  assert.deepEqual(showPlace(scene, found, true).canDo, ["light stone"]);
  assert.deepEqual(callFor(scene, "light stone"), { kind: "light", args: { target: "private.stone" } });
});
