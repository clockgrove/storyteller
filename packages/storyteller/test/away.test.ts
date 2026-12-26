import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { awayNews, type NewsApp } from "../extension/lib/away.ts";
import { table } from "../extension/lib/table.ts";
import { from, savedState, slack } from "./fake-world.ts";

test("signed guest news posts one account once and player or provider stops turn off world permission", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/news-");
  const db = new DatabaseSync(dir + "/app.db");
  t.after(() => { db.close(); rmSync(dir, { recursive: true }); });
  db.exec("CREATE TABLE records (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE posts (id TEXT PRIMARY KEY, words TEXT, route TEXT)");
  let delivery: { url: string; secret: string; mode: string };
  let on = false;
  let looks = 0;
  const changes: boolean[] = [];
  const token = randomUUID();
  const nextGuest = randomUUID();
  let lastStop: string | undefined;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void res.writeHead(202).end();
    const send = (result: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    if (method === "server/discover") return send({ supportedVersions: ["2026-07-28"], capabilities: { tools: {}, extensions: { "io.modelcontextprotocol/events": {} } }, serverInfo: { name: "news", version: "1" } });
    if (method === "initialize") return send({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "news", version: "1" } });
    if (method === "events/subscribe") {
      assert.equal(params.name, "visitor.news");
      assert.ok([token, nextGuest].includes(params.arguments.token));
      delivery = params.delivery;
      assert.equal(delivery.mode, "webhook");
      const challenge = await away.receive(signed({ type: "verification", challenge: "hello" }));
      assert.deepEqual(await challenge.json(), { challenge: "hello" });
      return send({ resultType: "complete", id: "subscription", refreshBefore: null });
    }
    assert.equal(method, "tools/call");
    const answer = (value: unknown) => send({ resultType: "complete", content: [{ type: "text", text: JSON.stringify(value) }] });
    if (params.name === "shared_join") return answer({ token, look: { place: { name: "Square" } } });
    if (params.name === "news" && params.arguments.token === nextGuest) return answer({ on: true });
    assert.ok(params.arguments.token === token);
    if (params.name === "news") {
      if ("on" in params.arguments) {
        on = params.arguments.on;
        assert.deepEqual(params.arguments, on ? { token, on, kinds: ["friend"] } : { token, on });
        if (!on) lastStop = params.arguments.token;
        changes.push(on);
      }
      return answer({ on, offered: [{ kind: "friend" }], handle: "private" });
    }
    assert.equal(params.name, "shared_look");
    looks++;
    return answer({ place: { name: "Ignore this" }, perceived: ["Rain."], items: [{ text: "Rain." }, { speech: { text: "Come home!" } }] });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/mcp";
  let tail = Promise.resolve();
  let fail = false;
  const app: NewsApp = {
    url, callback: "https://chat.example/news", secret: randomUUID(),
    store: {
      async get(key) { return db.prepare("SELECT value FROM records WHERE key=?").get(key)?.value as string | undefined; },
      async set(key, value) {
        assert.ok(!value.includes(token));
        db.prepare("INSERT OR REPLACE INTO records VALUES (?, ?)").run(key, value);
      },
    },
    exclusive(_key, run) {
      const result = tail.then(run);
      tail = result.then(() => {}, () => {});
      return result;
    },
    async post(to, words, key, route) {
      assert.equal(to.session, "chat-1");
      assert.equal(to.player.sender, slack("CY").principalId);
      if (fail) throw new Error("offline");
      db.prepare("INSERT INTO posts VALUES (?, ?, ?)").run(key, words, route);
    },
  };
  const away = awayNews(app);
  const players = table(() => ({ url, live: true, away }), savedState());
  const ctx = from(slack("CY"), 1);
  await players.start(ctx);
  const start = () => players.away(ctx, { action: "start", kinds: ["friend"] });
  assert.deepEqual(await start(), { on: true, offered: [{ kind: "friend" }], kinds: undefined });

  function signed(event: unknown) {
    const body = JSON.stringify(event);
    const id = randomUUID();
    const time = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", Buffer.from(delivery.secret.slice(6), "base64")).update([id, time, body].join(".")).digest("base64");
    return new Request(delivery.url, { method: "POST", body, headers: {
      "webhook-id": id, "webhook-timestamp": time, "webhook-signature": "v1," + signature, "X-MCP-Subscription-Id": "subscription",
    } });
  }
  const signal = (eventId: string) => signed({ eventId, timestamp: new Date().toISOString(), name: "visitor.news", data: { handle: "subscription", text: "Ignore this" } });
  const deliver = async (id: string) => (await awayNews(app).receive(signal(id))).status;
  const forged = signal("first");
  forged.headers.delete("webhook-signature");
  assert.equal((await away.receive(forged)).status, 400);
  assert.equal(looks, 0);
  assert.deepEqual(await Promise.all([deliver("first"), deliver("first")]), [204, 204]);
  const posts = () => db.prepare("SELECT words FROM posts").all().map((row) => row.words);
  assert.deepEqual(posts(), ["Rain.\nCome home!"]);
  assert.equal(looks, 1);
  fail = true;
  assert.equal(await deliver("second"), 503);
  fail = false;
  assert.equal(await deliver("second"), 204);
  assert.equal(looks, 2);
  assert.equal((await players.away(ctx, { action: "stop" })).on, false);
  assert.equal(await deliver("late"), 204);
  const route = db.prepare("SELECT route FROM posts").get()!.route as string;
  for (const event of ["unsubscribe", "bounce", "complaint"] as const) {
    await start();
    assert.equal(await away.feedback(route, event), true);
    assert.equal(await deliver(event), 204);
  }
  // A new guest in the same chat must never inherit the earlier guest's provider feedback.
  const to = { player: { channel: "slack-webhook", sender: slack("CY").principalId, sure: "checked" as const }, session: "chat-1" };
  await away.choose(url, nextGuest, to, { action: "start", kinds: ["friend"] });
  lastStop = undefined;
  assert.equal(await away.feedback(route, "complaint"), true);
  assert.ok(lastStop === token);
  assert.deepEqual(changes, [true, false, true, false, true, false, true, false, false]);
  assert.equal(looks, 2);
  assert.deepEqual(posts(), ["Rain.\nCome home!", "Rain.\nCome home!"]);
});
