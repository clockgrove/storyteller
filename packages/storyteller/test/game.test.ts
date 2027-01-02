import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { hide, newThread, type Slot, type Thread } from "../extension/lib/game.ts";
import { actLive as act, ask, begin } from "../extension/lib/live.ts";
import { readPlace, showPlace } from "../extension/lib/live-view.ts";
import { readAnswer, type Json } from "../extension/lib/world.ts";

const TOKEN = "eyJ.secret-token.sig";
const GAME = "cb8f21b2-b874-4404-a4ad-16a5101a5044";
const GUEST = "669b573f95d934f7da5733b953131d751c486b6e6e4c140396f31db0d691bdca";

let server: Server;
let url: string;
let calls: { name: string; arguments: Json }[];
/** What the fake world does with the next calls. */
let respond: (name: string) => Json | "drop" | "error";

const box = (n: number, tape: string) => ({ id: `yard.box${n}`, name: "box", description: tape, carried: false });
const place = {
  place: { id: "place-0", name: "Yard", description: "A yard." },
  exits: [{ id: "north", name: "north" }],
  things: [box(1, "Red tape."), box(2, "Blue tape."), { id: "yard.rock", name: "rock", description: "Grey.", carried: false }],
  people: [{ id: GUEST, name: "you" }, { id: "yard.ann", name: "Ann" }],
  actions: [{ kind: "wait" }, { kind: "listen" }, { kind: "pickup", objectId: "yard.box1" }, { kind: "pickup", objectId: "yard.box2" },
    { kind: "talk", characterId: "yard.ann" }, { kind: "status", characterId: GUEST }],
};
const answer = { gameId: GAME, guestId: GUEST, turn: 1, outcome: "playing", people: [{ id: GUEST, name: "you" }],
  look: { ok: true, exits: [{ name: "north" }, { name: "gate" }] } };
const structured = (value: Json): Json => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value });
function envelope(look: Json = place, more: Json = {}): Json {
  return structured({
    token: TOKEN, world: { worldId: GAME }, personaId: GUEST, look,
    may: { act: [{ kind: "wait" }, { kind: "attempt" }, { kind: "say" }] }, ...more,
  });
}
const world = (name: string) => envelope(place, name === "play_act" ? { outcome: { status: "committed" } } : {});
const startGame = async (url: string, thread: Slot, turn: number) => (await begin(url, thread, turn, false)).reply;

function slot(): Slot & { thread: Thread } {
  return {
    thread: newThread(),
    get() { return this.thread; },
    update(change) { this.thread = change(this.thread); },
  };
}

before(async () => {
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (request.method !== "POST") return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    const send = (message: Json) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...message }));
    };
    if (method === "initialize") {
      return send({ result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
    }
    if (method !== "tools/call") return send({ error: { code: -32601, message: "Method not found" } });
    calls.push(params);
    const result = respond(params.name);
    if (result === "drop") return void request.socket.destroy();
    if (result === "error") return send({ error: { code: -32602, message: `bad call with ${params.arguments.token}` } });
    send({ result });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  calls = [];
  respond = world;
});

test("the token and every id stay out of what the model sees, and still reach the world", async () => {
  const thread = slot();
  // Secrets hidden inside text that isn't the answer's own JSON must go too.
  respond = (name) => name === "play_act" ? { content: [{ type: "text", text: `yard.box1 is not listed ${TOKEN} ${GAME} ${GUEST}` }] } : world(name);
  const seen = [await startGame(url, thread, 0), await ask(url, thread, "look", {}), await act(url, thread, [{ do: "take box (Red tape)" }])];
  for (const secret of [TOKEN, GAME, GUEST, "yard.box"]) assert.ok(!JSON.stringify(seen).includes(secret), secret);
  const { key, ...sent } = calls.find(call => call.name === "play_act")!.arguments;
  assert.equal(typeof key, "string");
  assert.deepEqual(sent, { action: { kind: "attempt", text: "take box (Red tape)" }, token: TOKEN });
});

test("things of one name are told apart, and only what the world accepts is offered", async () => {
  const thread = slot();
  const seen = await startGame(url, thread, 0);
  assert.deepEqual(seen.here, ["box (Red tape): Red tape.", "box (Blue tape): Blue tape.", "rock: Grey."]);
  assert.deepEqual(seen.canDo, ["say to Ann"]);
  assert.deepEqual(seen.exits, ["north (to north)"]);
  assert.deepEqual(seen.alwaysThere, ["say:", "try:", "wait"]);
});

test("Free attempts preserve the player's words across verbs and languages", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  const words = ["listen", "smell the air", "Knock twice!", "pass", "  Écouter le vent  ", "敲门"];
  await act(url, thread, words.map(text => ({ do: text })));
  assert.deepEqual(calls.filter(c => c.name === "play_act").map(c => c.arguments.action),
    words.map(text => ({ kind: "attempt", text })));
});

test("Scene inspections spend a turn only when the answer is missing", async () => {
  const thread = slot();
  respond = name => envelope({
    ...place, place: { ...place.place, description: "A yard with a gate." },
    things: [...place.things, { id: "yard.letter", name: "letter" }],
  },
    name === "play_act" ? { outcome: { status: "committed" } } : {});
  await startGame(url, thread, 0);
  const local = ["look at the rock", "search rock", "read rock", "examine the gate"];
  const missing = ["look at the bell", "search cellar", "read letter", "read the yardstick", "examine the far wall"];
  const result = await act(url, thread, [...local, ...missing].map(words => ({ do: words })));
  assert.deepEqual((result.steps as Json[]).slice(0, local.length).map(s => s.looks ?? s.description),
    ["Grey.", "Grey.", "Grey.", "A yard with a gate."]);
  assert.deepEqual(calls.filter(c => c.name === "play_act").map(c => c.arguments.action),
    missing.map(text => ({ kind: "attempt", text })));
});

test("Clarification and missing recipients stop before any free attempt", async () => {
  const thread = slot();
  respond = () => envelope(place, { may: { act: [{ kind: "attempt" }, { kind: "say" },
    { kind: "go", exit: "arch", key: "one" }, { kind: "go", exit: "arch", key: "two" }] } });
  await startGame(url, thread, 0);
  const first = async (words: string) => ((await act(url, thread, [{ do: words }])).steps as Json[])[0]!;
  assert.equal((await first("say to Bo: Hello")).notInSight, "Bo");
  assert.equal((await first("say:")).note, "It needs the player's words. Ask what they want to say.");
  assert.equal((await first("whisper to Ann: secret")).unmatched, "whisper to Ann: secret");
  assert.equal((await first("go arch")).note, "Ask which choice the player means before acting.");
  assert.equal(calls.some(c => c.name === "play_act"), false);
});

test("Visible things can receive speech as attempts", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  const words = ["say to rock: open", "whisper to rock: open", "talk to rock: open"];
  await act(url, thread, words.map(text => ({ do: text })));
  assert.deepEqual(calls.filter(c => c.name === "play_act").map(c => c.arguments.action),
    words.map(text => ({ kind: "attempt", text })));
});

test("Room and shared name inspections use the scene without acting", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  const local = ["examine the room", "look", "look around the room", "search", "examine box"];
  const result = await act(url, thread, local.map(text => ({ do: text })));
  assert.deepEqual((result.steps as Json[]).map(s => s.looks ?? s.description),
    ["A yard.", "A yard.", "A yard.", "A yard.", "box (Red tape): Red tape.\nbox (Blue tape): Blue tape."]);
  assert.equal(calls.some(c => c.name === "play_act"), false);
});

test("Incomplete multiword choices need clarification before acting", async () => {
  const thread = slot();
  respond = () => envelope({ ...place, people: [...place.people, { id: "bo", name: "Bo" }] },
    { may: { act: [{ kind: "attempt" }, { kind: "carry", act: "give" }, { kind: "game-invite", gameId: "g" }] } });
  const seen = await startGame(url, thread, 0);
  for (const label of ["give box (Red tape) to Ann", "give box (Red tape) to Bo", "invite Bo to game"]) {
    assert.ok((seen.canDo as string[]).includes(label), label);
  }
  for (const words of ["give box (Red tape)", "invite Bo"]) {
    const result = await act(url, thread, [{ do: words }]);
    assert.deepEqual(result.steps, [{ unmatched: words, note: "Ask which choice the player means before acting." }]);
  }
  assert.equal(calls.some(c => c.name === "play_act"), false);
});

test("Speech attempts preserve the separate topic without selecting ready words", async () => {
  const thread = slot();
  respond = () => envelope(place, { may: { act: [{ kind: "attempt" },
    { kind: "talk", personId: "yard.ann", text: "Open sesame" }] }, outcome: { status: "committed" } });
  await startGame(url, thread, 0);
  await act(url, thread, [{ do: "talk to Ann", about: "the gate" }]);
  assert.deepEqual(calls.filter(c => c.name === "play_act").map(c => c.arguments.action),
    [{ kind: "attempt", text: "talk to Ann: the gate" }]);
});

test("Mentioning a letter in the room does not answer a request to read it", async () => {
  const thread = slot();
  respond = () => envelope({
    ...place, place: { ...place.place, description: "A letter lies on the desk." },
    things: [{ id: "letter", name: "letter" }],
  }, { outcome: { status: "committed" } });
  await startGame(url, thread, 0);
  await act(url, thread, [{ do: "read letter" }]);
  assert.deepEqual(calls.filter(c => c.name === "play_act").map(c => c.arguments.action),
    [{ kind: "attempt", text: "read letter" }]);
});

test("Without free attempts an unlisted act stays unmatched", async () => {
  const thread = slot();
  respond = () => envelope(place, { may: { act: [{ kind: "wait" }] } });
  await startGame(url, thread, 0);
  assert.deepEqual((await act(url, thread, [{ do: "listen" }])).steps, [{ unmatched: "listen", at: "Yard" }]);
  assert.equal(calls.some(c => c.name === "play_act"), false);
});

test("a shut way and a fixed thing can be tried, and absent people are not addressed", async () => {
  const thread = slot();
  respond = name => envelope({
    ...place, exits: [{ id: "gate" }], residents: [{ id: "yard.ann", name: "Ann" }],
  }, name === "play_act" ? { outcome: { status: "committed" } } : {});
  await startGame(url, thread, 0);
  const acted = () => calls.filter((call) => call.name === "play_act").map((call) => call.arguments.action);
  await act(url, thread, [{ do: "Go the gate" }]);
  await act(url, thread, [{ do: "take rock" }]);
  await act(url, thread, [{ do: "talk to Ann", about: "the gate" }]);
  const heard = await act(url, thread, [{ do: "try: listen" }]);
  assert.deepEqual(heard.steps, [{ did: "try: listen" }]);
  const before = calls.length;
  const looked = await act(url, thread, [{ do: "examine the rock" }, { do: "talk to rock" }, { do: "examine the yard" }, { do: "look around" }]);
  assert.deepEqual((looked.steps as Json[]).map((step) => step.looks ?? step.description), ["Grey.", "Grey.", "A yard.", "A yard."]);
  assert.deepEqual(calls.slice(before).map(c => c.name), ["play_look"], "one fresh observation serves the entire message");
  await act(url, thread, [{ do: "try: take the rock" }, { do: "try: sing to the rock" }]);
  assert.deepEqual(acted().slice(4), [{ kind: "attempt", text: "take the rock" }, { kind: "attempt", text: "sing to the rock" }]);
  const vague = await act(url, thread, [{ do: "talk to nobody" }, { do: "wait" }]);
  assert.deepEqual(vague.notDone, ["wait"], "nothing after it is done either");
  assert.deepEqual(acted().slice(0, 3), [{ kind: "go", exit: "gate" }, { kind: "attempt", text: "take rock" }, { kind: "talk", personId: "yard.ann", text: "the gate" }]);
});

test("several things are done in order, back over known ways, and stop at a refusal", async () => {
  const thread = slot();
  const rooms: Record<string, Record<string, string>> = { Yard: { north: "Hall" }, Hall: { south: "Yard", up: "Loft" }, Loft: { down: "Hall" } };
  let at = "Yard";
  respond = (name) => {
    let outcome: Json = { status: "committed" };
    if (name === "play_act") {
      const { kind, exit } = calls.at(-1)!.arguments.action as Json;
      if (kind === "attempt") outcome = { status: "refused", code: "anchored", reason: "The rock will not budge." };
      else at = rooms[at]?.[String(exit)] ?? at;
    }
    const exits = Object.entries(rooms[at]!).map(([id, name]) => ({ id, name }));
    return envelope({ ...place, place: { name: at }, exits }, { outcome });
  };
  await startGame(url, thread, 0);
  await act(url, thread, ["go north", "go up", "go down", "go south", "go north", "go up"].map((wish) => ({ do: wish })));
  assert.equal(at, "Loft");
  const back = await act(url, thread, [{ do: "go back to the Yard" }, { do: "take rock" }, { do: "go north" }]);
  assert.equal(at, "Yard");
  assert.deepEqual((back.steps as Json[]).map((step) => step.did ?? step.refused), ["go down", "go south", "The rock will not budge."]);
  assert.deepEqual(back.notDone, ["go north"]);
});

test("news accompanies every committed step of a walk", async () => {
  const thread = slot();
  const row = ["Yard", "Hall", "Loft"];
  let at = 0, moves = 0;
  respond = (name) => {
    if (name === "play_act") at += (calls.at(-1)!.arguments.action as Json).exit === "up" ? 1 : -1;
    const exits = [{ id: "up", name: row[at + 1] }, { id: "down", name: row[at - 1] }].filter(exit => exit.name);
    return envelope({ ...place, place: { name: row[at] }, exits }, {
      outcome: { status: "committed" }, items: name === "play_act" ? [{ text: `Bell ${++moves} stops.` }] : [],
    });
  };
  await startGame(url, thread, 0);
  const spelled = await act(url, thread, ["go up", "go up", "go down", "go down"].map((wish) => ({ do: wish })));
  assert.deepEqual([row[at], moves, spelled.notDone], ["Yard", 4, undefined]);
  assert.match(JSON.stringify(spelled.steps), /Bell 1 stops.*Bell 4 stops/);
  const walked = await act(url, thread, [{ do: "go back to the Loft" }]);
  assert.deepEqual([row[at], walked.notDone], ["Loft", undefined]);
});

test("walking to and fro costs the same each time, and far less than the world's own answers", async () => {
  const thread = slot();
  const long = "Salt on the rail, and gulls. ".repeat(12);
  let at = "Yard", raw = 0;
  respond = (name) => {
    if (name === "play_act") at = at === "Yard" ? "Hall" : "Yard";
    const now = { ...place, place: { id: at, name: at, description: `${at}. ${long}` }, answer: { ...answer, look: { ok: true, name: at, description: `${at}. ${long}`, exits: [{ name: "north" }] } }, actions: [{ kind: "move", exit: "north" }] };
    raw += JSON.stringify(now).length;
    return envelope(now, { outcome: { status: "committed" } });
  };
  await startGame(url, thread, 0);
  const sizes: number[] = [];
  for (let i = 0; i < 40; i++) sizes.push(JSON.stringify(await act(url, thread, [{ do: "go north" }])).length);
  assert.ok(sizes.at(-1)! <= sizes[3]!, `${sizes[3]} then ${sizes.at(-1)}`);
  assert.ok(sizes.reduce((sum, size) => sum + size, 0) < raw / 4);
});

test("a burning light is called lit, and what is left of it is told", async () => {
  const thread = slot();
  const lamp = { id: "yard.lamp", name: "lamp", description: "Tin.", carried: true, lit: true };
  const look = { ...place, things: [lamp], inventory: [lamp.id], lightLeft: { id: lamp.id, name: "lamp", left: 2, capacity: 4 } };
  const { scene, known } = readPlace(look, {}, thread.get().known, GUEST);
  const shown = showPlace(scene, known, true);
  assert.deepEqual(shown.carrying, ["lamp (lit): Tin."]);
  assert.equal(shown.lightLeft, "2 of 4");
});

test("words after the answer's JSON are kept beside it", () => {
  const won = { turn: 13, outcome: "won" };
  const expected = { ...won, message: "You have won." };
  assert.deepEqual(readAnswer({ content: [{ type: "text", text: `${JSON.stringify(won)}\nYou have won.` }] }), expected);
  assert.deepEqual(readAnswer({ ...structured(won), content: [{ type: "text", text: JSON.stringify(won) }, { type: "text", text: "You have won." }] }), expected);
});

test("starting over needs the player's yes in the very next turn", async () => {
  const thread = slot();
  const starts = () => calls.filter((call) => call.name === "play_start").length;
  await startGame(url, thread, 0);
  assert.equal((await startGame(url, thread, 4)).error, "confirm-first");
  assert.equal((await startGame(url, thread, 4)).error, "confirm-first", "the same turn can't confirm itself");
  assert.equal((await startGame(url, thread, 6)).error, "confirm-first", "an old question no longer counts");
  assert.equal(starts(), 1);
  assert.equal((await startGame(url, thread, 7)).error, undefined);
  assert.equal(starts(), 2);
});

test("a finished game still needs confirmation to replace its living world", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = name => name === "play_act" ? envelope(place, { outcome: { status: "committed" }, over: true }) : world(name);
  await act(url, thread, [{ do: "wait" }]);
  assert.equal((await startGame(url, thread, 5)).error, "confirm-first");
  assert.equal((await startGame(url, thread, 6)).error, undefined);
  assert.equal((await startGame(url, thread, 9)).error, "confirm-first");
});

test("a friend's ending does not abandon the player's world", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => envelope(place, { items: [{ text: "The race has ended." }] });
  assert.deepEqual((await ask(url, thread, "look", {})).since, [{ what: "The race has ended." }]);
  assert.equal((await startGame(url, thread, 5)).error, "confirm-first");
});

test("a world that can't be reached is reported, and the current game is kept", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => "drop";
  assert.equal((await ask(url, thread, "look", {})).error, "world-unreachable");
  await startGame(url, thread, 1);
  assert.equal((await startGame(url, thread, 2)).error, "game-opening");
  assert.equal(thread.thread.game?.token, TOKEN);
});

test("after a lost result the storyteller must look before it acts again", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = name => name === "play_act" ? "drop" : world(name);
  const first = (await act(url, thread, [{ do: "wait" }])).steps as Json[];
  assert.equal(first[0]?.error, "result-lost");
  respond = world;
  const attempts = calls.filter(call => call.name === "play_act");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[1], attempts[0]);
  const before = calls.length;
  assert.equal((await act(url, thread, [{ do: "wait" }])).error, "look-first");
  assert.equal(calls.length, before, "the world was not asked");
  await ask(url, thread, "look", {});
  assert.equal((await act(url, thread, [{ do: "wait" }])).error, undefined);
});

test("keyed replay returns stored refusals for actions and undos", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  let attempts = 0;
  respond = name => {
    if (name !== "play_act" && name !== "play_undo") return world(name);
    if (++attempts === 1) return "drop";
    const refusal = name === "play_act"
      ? { ok: false, status: 422, error: "unknown-id" }
      : { ok: false, status: 400, error: "bad-request", reason: "Nothing to undo." };
    return { isError: true, content: [{ type: "text", text: JSON.stringify(refusal) }] };
  };
  const told = await act(url, thread, [{ do: "wait" }]);
  assert.equal(attempts, 2);
  assert.equal((told.steps as Json[])[0]?.refused, "What this was about is no longer in sight, so it was not done.");
  assert.deepEqual(calls.slice(-3).map(call => call.name), ["play_act", "play_act", "play_look"]);

  attempts = 0;
  const undo = await ask(url, thread, "undo", {});
  assert.equal(attempts, 2);
  assert.equal(undo.error, "undo-refused");
  assert.equal(undo.reason, "Nothing to undo.");
});

test("a protocol error on replay cannot resolve a lost result", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  let attempts = 0;
  respond = name => name !== "play_act" ? world(name) : ++attempts === 1 ? "drop" : "error";
  const told = await act(url, thread, [{ do: "wait" }]);
  assert.equal(attempts, 2);
  assert.equal((told.steps as Json[])[0]?.error, "result-lost");
});

test("a call the world rejects outright is not a lost result, and its words stay out", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = (name) => (name === "play_act" ? "error" : world(name));
  const told = await act(url, thread, [{ do: "wait" }]);
  assert.equal((told.steps as Json[])[0]?.refused, "The world would not take this just now.");
  assert.equal(thread.thread.resultLost, false);
  assert.ok(!JSON.stringify(told).includes(TOKEN));
});

test("a game the world has forgotten can be replaced without asking", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => ({ isError: true, content: [{ type: "text", text: '{"ok":false,"status":401,"error":"invalid-token"}' }] });
  assert.equal((await ask(url, thread, "look", {})).error, "guest-gone");
  respond = world;
  assert.equal((await startGame(url, thread, 9)).error, undefined);
});

test("hide takes out phone numbers but leaves the world's other numbers", () => {
  const game = { gameId: "g-1", token: "t-1", guestId: null, narrator: null };
  const known = newThread().known;
  const text = "Call +1 (555) 987-6543, +447700900123, (020) 7946 0958 or 555-987-6543. The plaque reads 1066-1087; the dial shows 4 8 15 16 23 42.";
  assert.equal(
    hide({ text }, game, known).text,
    "Call [hidden], [hidden], [hidden] or [hidden]. The plaque reads 1066-1087; the dial shows 4 8 15 16 23 42.",
  );
});

test("waiting is accepted once, speech does not interrupt a private message and an unknown status stops it", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  const statuses = ["waiting", "committed", "interrupted"];
  respond = name => name === "play_act"
    ? envelope(place, {
        outcome: { status: statuses.shift() },
        items: [{ speech: { speaker: { name: "Ann" }, text: "Hello!" } }],
      })
    : world(name);
  const result = await act(url, thread, ["wait", "say: hello", "wait", "go north"].map(doIt => ({ do: doIt })));
  const steps = result.steps as Json[];
  assert.equal(steps[0]!.waiting, true);
  assert.equal(steps[1]!.did, "say: hello");
  assert.equal(steps[2]!.tried, "wait");
  assert.deepEqual(result.notDone, ["go north"]);
  assert.equal(calls.filter(c => c.name === "play_act").length, 3);
});

test("a lost result on both undo attempts requires a look", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = name => name === "play_undo" ? "drop" : world(name);
  assert.equal((await ask(url, thread, "undo", {})).error, "result-lost");
  const attempts = calls.filter(call => call.name === "play_undo");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[1], attempts[0]);
  assert.equal((await act(url, thread, [{ do: "wait" }])).error, "look-first");
});

test("an undo answer applies only to the question this guest saw", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  let undoId = "first";
  respond = name => name === "play_undo"
    ? envelope(place, { outcome: { status: "committed" } })
    : envelope({ ...place, undo: { undoId, needsYou: true } });
  assert.deepEqual((await ask(url, thread, "look", {})).undo, { needsYou: true, askedBy: undefined });
  undoId = "another";
  assert.equal((await ask(url, thread, "undo", { answer: "agree" })).error, "question-changed");
  assert.ok(!calls.some(c => c.name === "play_undo"));
  const result = await ask(url, thread, "undo", { answer: "decline" });
  assert.equal((result.outcome as Json).status, "committed");
  assert.equal(result.undo, undefined);
  assert.equal(calls.at(-1)?.arguments.undoId, "another");
  assert.equal(calls.at(-1)?.arguments.answer, "decline");
});

test("a private departure checks whether a friend took a remembered item", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  thread.update(state => ({ ...state, recentThings: ["yard.rock"] }));
  respond = name => name === "play_look"
    ? envelope({ ...place, things: [] }, { items: [{ text: "Ann took the rock." }] })
    : envelope({ ...place, place: { id: "hall", name: "Hall" }, things: [] }, { outcome: { status: "committed" } });
  const reply = await act(url, thread, [{ do: "go north" }]);
  assert.deepEqual(reply.since, [{ what: "Ann took the rock." }]);
  const step = (reply.steps as Json[])[0]!;
  assert.equal(step.place, "Hall");
  assert.equal(step.leftBehind, undefined);
});

test("a committed move survives being sent away on the following look", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = name => structured(name === "play_act"
    ? { outcome: { status: "committed", text: "You step through." }, items: [{ text: "Ann waved." }] }
    : { error: "not-joined" });
  const reply = await act(url, thread, [{ do: "go north" }, { do: "wait" }]);
  assert.deepEqual(reply.steps, [{ did: "go north", told: "You step through." }]);
  assert.deepEqual(reply.since, [{ what: "Ann waved." }]);
  assert.deepEqual(reply.notDone, ["wait"]);
  assert.equal((reply.now as Json).error, "sent-away");
});
