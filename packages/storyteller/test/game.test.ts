import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { act, ask, hide, newThread, startGame, type Slot, type Thread } from "../extension/lib/game.ts";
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
const world = (name: string): Json =>
  name === "start_game" ? structured({ gameId: GAME, token: TOKEN, narrator: null, answer })
    : name === "look" ? structured({ answer, ...place }) : structured({ answer });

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
  respond = (name) => name === "act" ? { content: [{ type: "text", text: `yard.box1 is not listed ${TOKEN} ${GAME} ${GUEST}` }] } : world(name);
  const seen = [await startGame(url, thread, 0), await ask(url, thread, "look", {}), await act(url, thread, [{ do: "take box (Red tape)" }])];
  for (const secret of [TOKEN, GAME, GUEST, "yard.box"]) assert.ok(!JSON.stringify(seen).includes(secret), secret);
  assert.deepEqual(calls.find((call) => call.name === "act")?.arguments, { action: { kind: "pickup", objectId: "yard.box1" }, gameId: GAME, token: TOKEN });
});

test("things of one name are told apart, and only what the world accepts is offered", async () => {
  const thread = slot();
  const seen = await startGame(url, thread, 0);
  assert.deepEqual(seen.here, ["box (Red tape): Red tape.", "box (Blue tape): Blue tape.", "rock: Grey."]);
  assert.deepEqual(seen.canDo, ["take box (Red tape)", "take box (Blue tape)", "talk to Ann"]);
  assert.deepEqual([seen.exits, seen.carrying], [["north", "gate"], "nothing"]);
  assert.deepEqual(seen.alwaysThere, ["wait", "listen"]);
});

test("a shut way and a fixed thing can be tried, and anything unknown never reaches the world", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  const acted = () => calls.filter((call) => call.name === "act").map((call) => call.arguments.action);
  await act(url, thread, [{ do: "Go the gate" }]);
  await act(url, thread, [{ do: "take rock" }]);
  await act(url, thread, [{ do: "talk to Ann", about: "the gate" }]);
  const heard = await act(url, thread, [{ do: "listen" }]);
  assert.deepEqual(heard.steps, [{ did: "listen", nothingNew: true }]);
  calls = calls.filter((call) => (call.arguments.action as Json | undefined)?.kind !== "listen");
  const before = calls.length;
  const looked = await act(url, thread, [{ do: "examine the rock" }, { do: "talk to rock" }, { do: "examine the far wall" }, { do: "look around" }]);
  assert.deepEqual((looked.steps as Json[]).map((step) => step.looks ?? step.description), ["Grey.", "Grey.", "A yard.", "A yard."]);
  assert.equal(calls.length, before, "looking asks the world nothing");
  await act(url, thread, [{ do: "try: take the rock" }, { do: "try: sing to the rock" }]);
  assert.deepEqual(acted().splice(3), [{ kind: "pickup", objectId: "yard.rock" }, { kind: "attempt", text: "sing to the rock" }], "a real action tried in words is still that action");
  const vague = await act(url, thread, [{ do: "take box" }, { do: "wait" }]);
  assert.deepEqual(vague.notDone, ["wait"], "nothing after it is done either");
  assert.deepEqual(acted().slice(0, 3), [{ kind: "move", exit: "gate" }, { kind: "pickup", objectId: "yard.rock" }, { kind: "talk", characterId: "yard.ann", topic: "the gate" }]);
});

test("several things are done in order, back over known ways, and stop at a refusal", async () => {
  const thread = slot();
  const rooms: Record<string, Record<string, string>> = { Yard: { north: "Hall" }, Hall: { south: "Yard", up: "Loft" }, Loft: { down: "Hall" } };
  let at = "Yard";
  respond = (name) => {
    const exits = Object.keys(rooms[at]!).map((exit) => ({ name: exit }));
    const answered = { ...answer, look: { ok: true, exits } };
    if (name === "act") {
      const { kind, exit } = calls.at(-1)!.arguments.action as { kind: string; exit: string };
      if (kind === "pickup") return structured({ ...answered, refusal: { code: "anchored", reason: "The rock will not budge." } });
      at = rooms[at]?.[exit] ?? at;
    }
    if (name !== "look") return world(name);
    return structured({ ...place, answer: answered, place: { id: at, name: at, description: "" }, exits, actions: exits.map((exit) => ({ kind: "move", exit: exit.name })) });
  };
  await startGame(url, thread, 0);
  await act(url, thread, ["go north", "go up", "go down", "go south", "go north", "go up"].map((wish) => ({ do: wish })));
  assert.equal(at, "Loft");
  const back = await act(url, thread, [{ do: "go back to the Yard" }, { do: "take rock" }, { do: "go north" }]);
  assert.equal(at, "Yard");
  assert.deepEqual((back.steps as Json[]).map((step) => step.did ?? step.refused), ["go down", "go south", "The rock will not budge."]);
  assert.deepEqual(back.notDone, ["go north"]);
});

test("news stops a long walk, but not steps the player spelled out", async () => {
  const thread = slot();
  const row = ["Yard", "Hall", "Loft"];
  let at = 0, moves = 0;
  respond = (name) => {
    const exits = [{ name: "up" }, { name: "down" }].filter((exit) => row[at + (exit.name === "up" ? 1 : -1)]);
    if (name === "act") at += (calls.at(-1)!.arguments.action as Json).exit === "up" ? 1 : -1;
    const now = [{ name: "up" }, { name: "down" }].filter((exit) => row[at + (exit.name === "up" ? 1 : -1)]);
    const answered = { ...answer, look: { ok: true, exits: now }, ...(name === "act" ? { changes: [{ kind: "sound-stopped", text: `Bell ${++moves} stops.` }] } : {}) };
    if (name === "act") return structured({ answer: answered });
    if (name !== "look") return world(name);
    return structured({ ...place, answer: { ...answered, look: { ok: true, exits } }, place: { id: row[at], name: row[at], description: "" }, exits, actions: exits.map((exit) => ({ kind: "move", exit: exit.name })) });
  };
  await startGame(url, thread, 0);
  const spelled = await act(url, thread, ["go up", "go up", "go down", "go down"].map((wish) => ({ do: wish })));
  assert.deepEqual([row[at], moves, spelled.notDone], ["Yard", 4, undefined]);
  assert.match(JSON.stringify(spelled.steps), /Bell 1 stops.*Bell 4 stops/);
  const walked = await act(url, thread, [{ do: "go back to the Loft" }]);
  assert.deepEqual([row[at], walked.notDone], ["Hall", ["go up"]]);
});

test("walking to and fro costs the same each time, and far less than the world's own answers", async () => {
  const thread = slot();
  const long = "Salt on the rail, and gulls. ".repeat(12);
  let at = "Yard", raw = 0;
  respond = (name) => {
    if (name === "act") at = at === "Yard" ? "Hall" : "Yard";
    const now = { ...place, place: { id: at, name: at, description: `${at}. ${long}` }, answer: { ...answer, look: { ok: true, name: at, description: `${at}. ${long}`, exits: [{ name: "north" }] } }, actions: [{ kind: "move", exit: "north" }] };
    raw += JSON.stringify(now).length;
    return structured(name === "start_game" ? { ...now, gameId: GAME, token: TOKEN } : now);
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
  const burning = { ...answer, inventory: [lamp], lightLeft: { id: "yard.lamp", name: "lamp", left: 2, capacity: 4 } };
  respond = (name) => name === "look" ? structured({ answer: burning, ...place, things: [lamp] }) : name === "act" ? structured(burning) : world(name);
  assert.deepEqual((await startGame(url, thread, 0)).carrying, ["lamp (lit): Tin."]);
  assert.equal(((await act(url, thread, [{ do: "wait" }])).steps as Json[])[0]?.lightLeft, "2 of 4");
});

test("words after the answer's JSON are kept beside it", () => {
  const won = { turn: 13, outcome: "won" };
  const expected = { ...won, message: "You have won." };
  assert.deepEqual(readAnswer({ content: [{ type: "text", text: `${JSON.stringify(won)}\nYou have won.` }] }), expected);
  assert.deepEqual(readAnswer({ ...structured(won), content: [{ type: "text", text: JSON.stringify(won) }, { type: "text", text: "You have won." }] }), expected);
});

test("starting over needs the player's yes in the very next turn", async () => {
  const thread = slot();
  const starts = () => calls.filter((call) => call.name === "start_game").length;
  await startGame(url, thread, 0);
  assert.equal((await startGame(url, thread, 4)).error, "confirm-first");
  assert.equal((await startGame(url, thread, 4)).error, "confirm-first", "the same turn can't confirm itself");
  assert.equal((await startGame(url, thread, 6)).error, "confirm-first", "an old question no longer counts");
  assert.equal(starts(), 1);
  assert.equal((await startGame(url, thread, 7)).error, undefined);
  assert.equal(starts(), 2);
});

test("a finished game can be replaced without asking", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = (name) => name === "act" ? structured({ turn: 13, outcome: "won" }) : world(name);
  await act(url, thread, [{ do: "listen" }]);
  assert.equal((await startGame(url, thread, 5)).error, undefined);
  assert.equal((await startGame(url, thread, 9)).error, "confirm-first", "the new game is protected again");
});

test("a game that ended without the player's own action is replaced without asking", async () => {
  for (const seen of [structured({ answer: { ...answer, outcome: "won" }, ...place }), structured({ ok: false, error: "unknown-game" })]) {
    const thread = slot();
    respond = world;
    await startGame(url, thread, 0);
    let first = true;
    respond = (name) => name === "look" && first ? (first = false, seen) : world(name);
    assert.equal((await startGame(url, thread, 5)).error, undefined);
  }
});

test("a world that can't be reached is reported, and the current game is kept", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => "drop";
  assert.equal((await ask(url, thread, "look", {})).error, "world-unreachable");
  await startGame(url, thread, 1);
  assert.equal((await startGame(url, thread, 2)).error, "world-unreachable");
  assert.equal(thread.thread.game?.token, TOKEN);
});

test("after a lost result the storyteller must look before it acts again", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => "drop";
  const first = (await act(url, thread, [{ do: "wait" }])).steps as Json[];
  assert.equal(first[0]?.error, "result-lost");
  respond = world;
  assert.equal(calls.filter((call) => call.name === "act").length, 1, "the action was sent once");
  const before = calls.length;
  assert.equal((await act(url, thread, [{ do: "wait" }])).error, "look-first");
  assert.equal(calls.length, before, "the world was not asked");
  await ask(url, thread, "look", {});
  assert.equal((await act(url, thread, [{ do: "wait" }])).error, undefined);
});

test("a call the world rejects outright is not a lost result, and its words stay out", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = (name) => (name === "act" ? "error" : world(name));
  const told = await act(url, thread, [{ do: "wait" }]);
  assert.equal((told.steps as Json[])[0]?.error, "world-refused-call");
  assert.equal(thread.thread.resultLost, false);
  assert.ok(!JSON.stringify(told).includes(TOKEN));
});

test("a game the world has forgotten can be replaced without asking", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => ({ isError: true, content: [{ type: "text", text: '{"ok":false,"status":401,"error":"invalid-token"}' }] });
  assert.equal((await ask(url, thread, "look", {})).error, "game-gone");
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
