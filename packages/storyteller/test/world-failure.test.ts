import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";

import { callGuest, type Json } from "../extension/lib/world.ts";

function capture(t: TestContext) {
  const lines: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => {
    assert.equal(args.length, 1);
    assert.match(String(args[0]), /^World call failed tool=\w+ elapsedMs=\d+ .+$/);
    lines.push(String(args[0]).replace(/ elapsedMs=\d+ /, " "));
  });
  return lines;
}

// Exercise the real SDK and HTTP transport, including a dropped socket after receipt.
async function endpoint(t: TestContext, ...answers: (number | Json | (() => void) | "drop" | "timeout")[]) {
  const calls: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== "POST") return void response.writeHead(405).end();
    let body = "";
    for await (const chunk of request) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    const send = (result: Json) => response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    if (method === "initialize") {
      send({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "test", version: "1" } });
      return;
    }
    if (method !== "tools/call") return void response.writeHead(400).end();
    calls.push(params.name);
    const answer = answers.shift() ?? 500;
    if (typeof answer === "function") return answer();
    if (answer === "drop") return void request.socket.destroy();
    if (answer === "timeout") return t.mock.timers.tick(20_001);
    if (typeof answer === "number") return void response.writeHead(answer).end("private response");
    send({ content: [], structuredContent: answer });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { calls, server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp` };
}

test("entry1 logs the world status and code or missing result for each failed tool", async t => {
  const lines = capture(t);
  const { url, calls } = await endpoint(t, { ok: false, status: 503, code: "database_unavailable" }, {}, {}, 403);
  for (const name of ["play_act", "play_look", "play_act", "play_look"] as const) await callGuest(url, name, {});
  assert.deepEqual(calls, ["play_act", "play_look", "play_act", "play_look"]);
  assert.deepEqual(lines, [
    "World call failed tool=play_act world status=503 code=database_unavailable",
    "World call failed tool=play_look missing=look",
    "World call failed tool=play_act missing=outcome",
    "World call failed tool=play_look http=403",
  ]);
});

test("entry2 messages, causes, arguments and untrusted world codes stay private", async t => {
  const lines = capture(t);
  const args = { token: "eyJ.private.sig", words: "open the red gate", gameId: "game-private", guestId: "guest-private" };
  const privateText = JSON.stringify(args);
  const { url } = await endpoint(t, { ok: false, status: 400, code: args.guestId, reason: privateText });
  await callGuest(url, "play_act", args);
  const cause = Object.assign(new Error(privateText), { code: "ECONNRESET" });
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError(privateText, { cause }); });
  await callGuest(url + "/other", "play_act", args);
  for (const secret of Object.values(args)) assert.ok(!lines.join("").includes(secret));
  assert.deepEqual(lines, [
    "World call failed tool=play_act world status=400 code=unknown",
    "World call failed tool=play_act network=ECONNRESET",
  ]);
});

test("entry3 a look recovers once and logs every failed attempt", async t => {
  const lines = capture(t);
  const ok = { look: { place: "here" } };
  const { url, calls } = await endpoint(t, "drop", ok, 502, ok, { status: 503, code: "busy" }, 503);
  for (let i = 0; i < 2; i++) assert.deepEqual(await callGuest(url, "play_look", {}), { reached: true, value: ok });
  assert.deepEqual(await callGuest(url, "play_look", {}), { reached: false });
  assert.deepEqual(calls, Array(6).fill("play_look"));
  assert.deepEqual(lines, [
    "World call failed tool=play_look network=UND_ERR_SOCKET",
    "World call failed tool=play_look http=502",
    "World call failed tool=play_look world status=503 code=busy",
    "World call failed tool=play_look http=503",
  ]);
});

test("entry4 only a connection failure before sending allows another action attempt", async t => {
  const lines = capture(t);
  const { url, calls } = await endpoint(t, "drop", 503, { status: 500, code: "internal" });
  for (const name of ["play_act", "play_start", "play_undo"] as const) assert.equal((await callGuest(url, name, {})).reached, false);
  assert.deepEqual(calls, ["play_act", "play_start", "play_undo"]);
  assert.equal(lines.length, 3);
  const { server, url: closed } = await endpoint(t);
  await new Promise<void>(resolve => server.close(() => resolve()));
  assert.deepEqual(await callGuest(closed, "play_act", {}), { reached: false });
  assert.deepEqual(lines.slice(3), Array(2).fill("World call failed tool=play_act network=ECONNREFUSED"));
});

test("entry4 a failed lookup retries the same action and sends it only once", async t => {
  const lines = capture(t);
  const outcome = { status: "committed" };
  const { url, calls } = await endpoint(t, { outcome });
  const send = globalThis.fetch;
  const attempts: Json[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const message = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (message?.method === "tools/call") {
      attempts.push(message.params.arguments);
      if (attempts.length === 1) throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    }
    return send(input, init);
  });
  const args = { key: "one", action: { kind: "wait" } };
  assert.deepEqual(await callGuest(url, "play_act", args), { reached: true, value: { outcome } });
  assert.deepEqual(attempts, [args, args]);
  assert.deepEqual(calls, ["play_act"]);
  assert.deepEqual(lines, ["World call failed tool=play_act network=ENOTFOUND"]);
});

test("entry1 private start logs only unexpected token challenges", async t => {
  const lines = capture(t);
  const args = { entry: "invited", key: "private-key" };
  const challenge = { ok: false, status: 409, error: "token-needed" };
  const issued = { ...challenge, token: "private-token" };
  const started = { token: issued.token, look: {}, world: { worldId: "private-world" } };
  const { url } = await endpoint(t, issued, started, challenge, issued);
  assert.deepEqual(await callGuest(url, "play_start", args), { reached: true, value: issued });
  const confirmed = { ...args, token: issued.token };
  assert.deepEqual(await callGuest(url, "play_start", confirmed), { reached: true, value: started });
  assert.deepEqual(lines, []);
  await callGuest(url, "play_start", args);
  await callGuest(url, "play_start", confirmed);
  assert.deepEqual(lines, Array(2).fill("World call failed tool=play_start world status=409 code=token-needed"));
});

test("entry1 caller cancellation is logged as aborted without retry", async t => {
  const lines = capture(t);
  const controller = new AbortController();
  const { url, calls } = await endpoint(t, () => controller.abort("private reason"));
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await callGuest(url, "play_look", {}, controller.signal), { reached: false });
  }
  assert.deepEqual(calls, ["play_look"]);
  assert.deepEqual(lines, Array(2).fill("World call failed tool=play_look aborted"));
});

test("entry1 an SDK timeout is identified without logging the request", async t => {
  const lines = capture(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { url } = await endpoint(t, "timeout");
  await callGuest(url, "play_act", {});
  assert.deepEqual(lines, ["World call failed tool=play_act timeout"]);
});

test("entry5 the SDK deadline ends a look without another request", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { url, calls } = await endpoint(t, "timeout");
  assert.deepEqual(await callGuest(url, "play_look", {}), { reached: false });
  assert.deepEqual(calls, ["play_look"]);
});
