import assert from "node:assert/strict";
import { test } from "node:test";

import { callFor, readPlace, showPlace } from "../extension/lib/live-view.ts";
import { newKnown } from "../extension/lib/view.ts";
import type { Json } from "../extension/lib/world.ts";

const look = {
  people: [{ id: "a", name: "Ann" }, { id: "b", name: "Bo" }],
  things: [{ id: "l", name: "lamp" }, { id: "k", name: "key" }], inventory: ["k"],
};
const read = (may: Json) => readPlace(look, may, newKnown(), null).scene;

test("Both lists offer named choices and send exactly the selected action", () => {
  const cases: [string, Json, Json][] = [
    ["say: hello", { kind: "say" }, { text: "hello" }],
    ["emote: waves", { kind: "emote" }, { text: "waves" }],
    ["try: fly", { kind: "attempt" }, { text: "fly" }],
    ["whisper to Ann: yes", { kind: "whisper", personId: "a" }, { text: "yes" }],
    ["invite Bo to game", { kind: "game-invite", gameId: "race" }, { personaId: "b" }],
    ["join game", { kind: "game-join", gameId: "race" }, {}],
    ["view or play lamp", { kind: "play" }, { target: "l" }],
    ["drop key", { kind: "carry" }, { act: "drop", thingId: "k" }],
    ["take lamp", { kind: "carry" }, { act: "pickup", thingId: "l" }],
    ["give key to Ann", { kind: "carry", act: "give" }, { thingId: "k", toId: "a" }],
    ...["present", "including-away", "withdraw"].map((choice): [string, Json, Json] =>
      [`harm-agreement ${choice}`, { kind: "harm-agreement" }, { choice }]),
  ];
  for (const [label, partial, fields] of cases) {
    const { kind, ...args } = partial;
    for (const may of [{ act: [{ ...partial, ...fields }] }, { act: [], inputs: [partial] }]) {
      const scene = read(may);
      const shown = showPlace(scene, newKnown(), true);
      const offers = [...(shown.canDo as string[] ?? []), ...(shown.alwaysThere as string[] ?? [])];
      if ("text" in fields && may.act.length) {
        assert.deepEqual(shown.onlyOnRequest, [label]);
        assert.ok(!offers.includes(label), label);
      } else assert.ok(offers.includes(label) || offers.includes(label.replace(/: .*/, "")) || offers.includes(label.split(" ")[0]), label);
      assert.deepEqual(callFor(scene, label), { kind, args: { ...args, ...fields } }, label);
    }
  }
});

test("Fixed fields survive selection and incomplete choices ask instead of guessing", () => {
  const scene = read({
    act: [
      { kind: "go", exit: "arch", confirm: "open" },
      { kind: "say", text: "Open sesame" },
      { kind: "game-invite", gameId: "g", personaId: "a", sideId: "red" },
      { kind: "play", target: "l" },
    ],
    inputs: [
      { kind: "whisper", personId: "b" }, { kind: "carry", thingId: "k" },
      { kind: "game-invite", gameId: "g", sideId: "blue" }, { kind: "harm-agreement" },
    ],
  });
  assert.deepEqual(callFor(scene, "go arch"), { kind: "go", args: { exit: "arch", confirm: "open" } });
  assert.deepEqual(callFor(scene, "invite Ann to game"), { kind: "game-invite", args: { gameId: "g", personaId: "a", sideId: "red" } });
  assert.deepEqual(callFor(scene, "invite Bo to game"), { kind: "game-invite", args: { gameId: "g", personaId: "b", sideId: "blue" } });
  assert.deepEqual(callFor(scene, "whisper to Bo"), { wordless: true });
  assert.deepEqual(callFor(scene, "harm-agreement"), { unclear: true });
  const twoGames = read({ inputs: ["g", "h"].map(gameId => ({ kind: "game-invite", gameId })) });
  assert.deepEqual(callFor(twoGames, "invite Bo to game"), { unclear: true });
  for (const wrong of ["say: something else", "whisper to Ann: secret", "play key", "take lamp"]) {
    assert.equal(callFor(scene, wrong), null, wrong);
  }
});

test("Only words the world has ready wait until they are asked for", () => {
  const scene = read({
    act: [{ kind: "go", exit: "arch" }, { kind: "play", target: "l" }, { kind: "attempt", text: "open the gate with the key" }, { kind: "talk", personId: "a", text: "Open sesame" }],
    inputs: [{ kind: "attempt" }],
  });
  const { onlyOnRequest, canDo } = showPlace(scene, newKnown(), true);
  assert.deepEqual(onlyOnRequest, ["try: open the gate with the key", "talk to Ann: Open sesame"]);
  assert.ok((canDo as string[]).includes("go arch") && (canDo as string[]).includes("view or play lamp"));
});

test("Absent inputs behave like an empty list for legacy worlds", () => {
  const act = [{ kind: "say" }, { kind: "whisper", personId: "a" }, { kind: "wait" }];
  const scene = read({ act });
  assert.deepEqual(scene, read({ act, inputs: [] }));
  assert.deepEqual(callFor(scene, "whisper to Ann: hi"), { kind: "whisper", args: { personId: "a", text: "hi" } });
});

test("Game choices select each open game and starting place without exposing ids", () => {
  const joins = [{ kind: "game-join", gameId: "g1" }, { kind: "game-join", gameId: "g2" }];
  const starts = ["north", "south"].map(startId => ({ kind: "game-start", game: "race", startId }));
  const seats = ["north", "south"].map(startId => ({ kind: "game-join", gameId: "g1", startId }));
  for (const act of [joins, starts, seats]) {
    const label = act === starts ? "start race" : "join game";
    const scene = read({ act });
    const shown = showPlace(scene, newKnown(), true);
    const labels = [label + " 1", label + " 2"];
    assert.deepEqual(shown.canDo, labels);
    assert.deepEqual(shown.onlyOnRequest ?? [], []);
    assert.deepEqual(callFor(scene, label), { unclear: true });
    act.forEach(({ kind, ...args }, i) => assert.deepEqual(callFor(scene, labels[i]), { kind, args }));
  }
  const scene = read({ inputs: joins.map(({ gameId }) => ({ kind: "game-invite", gameId })) });
  assert.deepEqual(callFor(scene, "invite Bo to game 2"), { kind: "game-invite", args: { gameId: "g2", personaId: "b" } });
});

test("Colons in names allow ordinary matching while fixed words stay exact", () => {
  const scene = readPlace({ things: [{ id: "s", name: "Sign: keep out" }] }, {
    act: [{ kind: "play", target: "s" }, { kind: "say", text: "Keep out" }],
  }, newKnown(), null).scene;
  for (const label of ["play Sign: keep out", "view or play sign: keep out", "look at the Sign: keep out", "listen to Sign: keep out"]) {
    assert.deepEqual(callFor(scene, label), { kind: "play", args: { target: "s" } });
  }
  assert.deepEqual(callFor(scene, "say: Keep out"), { kind: "say", args: { text: "Keep out" } });
  assert.equal(callFor(scene, "say: keep out"), null);
});
