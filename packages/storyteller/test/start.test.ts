import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/client";

import { newThread } from "../extension/lib/game.ts";
import { begin, enter } from "../extension/lib/live.ts";
import { table, type Store } from "../extension/lib/table.ts";
import { callGuest, guestTools, type Json } from "../extension/lib/world.ts";
import { fakeWorld, from, savedState, slack } from "./fake-world.ts";

const turn = (n: number) => from(slack("ANN"), n);

// A fake world that makes a game before sending its answer, even if nobody receives it.
async function opening(t: TestContext) {
  const origins = new Map<string, string>();
  const games = new Map<string, Json>();
  const entries = new Map<string, string>();
  const store: Store = {
    get: async key => entries.get(key),
    set: async (key, value) => void entries.set(key, value),
  };
  const control = {
    drop: false,
    beforeReply: () => Promise.resolve(),
    savedAtCreation: "",
  };
  const server = createServer(async (request, response) => {
    if (request.method !== "POST") return void response.writeHead(405).end();
    let body = "";
    for await (const chunk of request) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    const send = (result: Json) => response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    if (method === "initialize") {
      return send({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
    }
    if (method !== "tools/call") return void response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }));
    const answer = (value: Json) => send({ content: [], structuredContent: value });
    const { token, key, entry } = params.arguments;
    const look = { place: { id: "yard", name: "Yard", description: "A sunny yard." }, people: [], things: [], actions: [], exits: [] };
    if (params.name === "play_look") {
      return answer([...games.values()].some(game => game.token === token) ? { look } : { error: "invalid-token" });
    }
    if (params.name !== "play_start" || entry !== "invited" || !key) return answer({ error: "bad-request" });
    if (!token) {
      origins.set(key, randomUUID());
      return answer({ ok: false, status: 409, error: "token-needed", token: origins.get(key) });
    }
    if (origins.get(key) !== token) return answer({ ok: false, status: 401, error: "invalid-token" });
    if (!games.has(key)) {
      control.savedAtCreation = [...entries.values()].join("");
      games.set(key, { world: { worldId: randomUUID() }, token: randomUUID(), look });
    }
    await control.beforeReply();
    if (control.drop) return response.destroy();
    return answer(games.get(key)!);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  const app = () => table(() => ({ url, store, secret: "test store for starts" }), savedState());
  return { app, games, origins, control, entries, url };
}

test("entry1 a 30 second private start gives the usual welcome", async t => {
  const { app, control } = await opening(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  control.beforeReply = async () => t.mock.timers.tick(30_000);
  const reply = await app().start(turn(1));
  assert.equal(reply.place, "Yard");
  assert.equal(reply.description, "A sunny yard.");
  assert.equal(reply.error, undefined);
});

for (const loss of ["timeout", "disconnect"]) {
  test(`entry2 another app recovers one private game after ${loss}`, async t => {
    const { app, games, origins, control, entries } = await opening(t);
    if (loss === "timeout") {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      control.beforeReply = async () => t.mock.timers.tick(60_001);
    } else control.drop = true;
    const lost = await app().start(turn(1));
    assert.equal(lost.error, "game-opening");
    const [key, origin] = [...origins][0]!;
    assert.ok(control.savedAtCreation.includes(key) && !control.savedAtCreation.includes(origin));
    control.beforeReply = () => Promise.resolve();
    control.drop = false;
    const reply = await app().start(turn(2));
    assert.equal(reply.place, "Yard");
    assert.equal(games.size, 1);
    const saved = [...entries.values()].join("");
    assert.ok(!saved.includes(key));
    for (const token of [origin, String(games.get(key)!.token)]) {
      assert.ok(!JSON.stringify([lost, reply, saved]).includes(token));
    }
    const game = await app().game(turn(3));
    assert.ok(game && game.token === games.get(key)!.token);
    assert.equal(game.gameId, (games.get(key)!.world as Json).worldId);
  });
}

test("entry3 a lost start tells the player when to write again", async t => {
  const { app, control } = await opening(t);
  control.drop = true;
  assert.deepEqual(await app().start(turn(1)), {
    ok: false, error: "game-opening",
    reason: "Tell the player their game may still be opening and they can write again in a moment.",
  });
});

test("entry4 a yes starts a new game even after a lost start", async t => {
  const { url, control, games } = await opening(t);
  const app = table(() => ({ url }), savedState());
  control.drop = true;
  assert.equal((await app.start(turn(1))).error, "game-opening");
  control.drop = false;
  assert.equal((await app.start(turn(2))).place, "Yard");
  assert.equal(games.size, 1);
  assert.equal((await app.start(turn(3))).error, "confirm-first");
  assert.equal((await app.start(turn(4))).place, "Yard");
  assert.equal(games.size, 2);

  assert.equal((await app.start(turn(5))).error, "confirm-first");
  control.drop = true;
  assert.equal((await app.start(turn(6))).error, "game-opening");
  assert.equal(games.size, 3);
  control.drop = false;
  assert.equal((await app.start(turn(7))).error, "confirm-first");
  assert.equal((await app.start(turn(8))).place, "Yard");
  assert.equal(games.size, 4);
});

test("entry5 a rejected start gets one fresh welcome in the same turn", async t => {
  const { app, control, origins, games } = await opening(t);
  control.drop = true;
  await app().start(turn(1));
  control.drop = false;
  origins.clear();
  const reply = await app().start(turn(2));
  assert.equal(reply.error, undefined);
  assert.equal(reply.place, "Yard");
  assert.equal(games.size, 2);
});

test("entry6 invitation and live admission and other tools keep 20 seconds", async t => {
  const world = await fakeWorld();
  t.after(() => world.close());
  const calls = t.mock.method(Client.prototype, "callTool");
  let thread = newThread();
  const slot = { get: () => thread, update: (change: (old: typeof thread) => typeof thread) => { thread = change(thread); } };
  await begin(world.url, slot, 1, false, undefined, "invite");
  await enter(world.url, slot);
  for (const name of guestTools) {
    if (name !== "play_start" && name !== "play_join") await callGuest(world.url, name, {});
  }
  assert.deepEqual(world.calls.slice(0, 2), [
    { name: "play_join", arguments: { invitation: "invite" } },
    { name: "play_join", arguments: {} },
  ]);
  assert.equal(calls.mock.calls.length, guestTools.length);
  for (const call of calls.mock.calls) assert.equal(call.arguments[1]?.timeout, 20_000);
});
