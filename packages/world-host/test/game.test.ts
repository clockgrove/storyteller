import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";

import { newThread, play, startGame, type Slot, type Thread } from "../extension/lib/game.ts";
import { readAnswer, type Json } from "../extension/lib/world.ts";

const TOKEN = "eyJ.secret-token.sig";
const GAME = "cb8f21b2-b874-4404-a4ad-16a5101a5044";
const GUEST = "669b573f95d934f7da5733b953131d751c486b6e6e4c140396f31db0d691bdca";

let server: Server;
let url: string;
let calls: { name: string; arguments: Json }[];
/** What the fake world does with the next calls. */
let respond: (name: string) => Json | "drop";

const answer = { gameId: GAME, guestId: GUEST, turn: 1, people: [{ id: GUEST, name: "you" }] };
const structured = (value: Json): Json => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value });
const world = (name: string): Json =>
  name === "start_game" ? structured({ gameId: GAME, token: TOKEN, narrator: null, answer }) : structured({ answer });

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
    const { params } = JSON.parse(body);
    calls.push(params);
    const result = respond(params.name);
    if (result === "drop") return void request.socket.destroy();
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});
after(() => server.close());
beforeEach(() => {
  calls = [];
  respond = world;
});

test("the token, game id and guest id never leave a tool, and still reach the world", async () => {
  const thread = slot();
  // Secrets hidden inside text that isn't the answer's own JSON must go too.
  respond = (name) => name === "start_game" ? world(name) : { content: [{ type: "text", text: `not json ${TOKEN} ${GAME} ${GUEST}` }] };
  const seen = [
    await startGame(url, thread, 0),
    await play(url, thread, "look", {}),
    await play(url, thread, "act", { action: { kind: "status", characterId: "you" } }),
  ];
  for (const secret of [TOKEN, GAME, GUEST]) assert.ok(!JSON.stringify(seen).includes(secret));
  assert.deepEqual(calls[2]?.arguments, { action: { kind: "status", characterId: GUEST }, gameId: GAME, token: TOKEN });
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
  await play(url, thread, "act", { action: { kind: "listen" } });
  assert.equal((await startGame(url, thread, 5)).error, undefined);
  assert.equal((await startGame(url, thread, 9)).error, "confirm-first", "the new game is protected again");
});

test("a world that can't be reached is reported, and the current game is kept", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => "drop";
  assert.equal((await play(url, thread, "look", {})).error, "world-unreachable");
  await startGame(url, thread, 1);
  assert.equal((await startGame(url, thread, 2)).error, "world-unreachable");
  assert.equal(thread.thread.game?.token, TOKEN);
});

test("after a lost result the host must look before it acts again", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => "drop";
  assert.equal((await play(url, thread, "act", { action: { kind: "wait" } })).error, "result-lost");
  respond = world;
  const before = calls.length;
  assert.equal((await play(url, thread, "act", { action: { kind: "wait" } })).error, "look-first");
  assert.equal(calls.length, before, "the world was not asked");
  await play(url, thread, "look", {});
  assert.equal((await play(url, thread, "act", { action: { kind: "wait" } })).error, undefined);
});

test("a game the world has forgotten can be replaced without asking", async () => {
  const thread = slot();
  await startGame(url, thread, 0);
  respond = () => ({ isError: true, content: [{ type: "text", text: '{"ok":false,"status":401,"error":"invalid-token"}' }] });
  assert.equal((await play(url, thread, "look", {})).error, "game-gone");
  respond = world;
  assert.equal((await startGame(url, thread, 9)).error, undefined);
});
