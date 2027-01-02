import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

import type { Json } from "../extension/lib/world.ts";
import { world } from "./local-world.ts";
import { forms, prepared } from "./world-media.ts";

/** Turns on uploads. No provider is asked: the local world gets a check that passes every file. */
const uploads = { limitMicrousd: 1, allowanceMicrousd: 1000, providers: { judge: {} } };

/** World dev verifies the credential and produces the guest view. Supply prepared parts at that same HTTP boundary. */
export async function mediaWorld(t: TestContext, parts: (form: string, answer: Json) => Promise<unknown[]> | unknown[] = prepared, requestsPerMinute?: number) {
  const backend = { calls: [] as string[], turns: [] as Json[], budget: { spent: false }, discovery: undefined as undefined | ((body: Json, res: ServerResponse) => boolean) };
  const server = createServer();
  // After hooks run in registration order. Drain the proxy while its world is still listening.
  t.after(() => server.listening ? server[Symbol.asyncDispose]() : undefined);
  const engine = await world(t, async () => new Response(), false, uploads, requestsPerMinute, true);
  server.on("request", async (req, res) => {
    backend.calls.push(req.url!.split("?")[0]!);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (backend.discovery && req.url === "/mcp" && body.length && backend.discovery(JSON.parse(body.toString()), res)) return;
    const headers = new Headers();
    for (const key of ["authorization", "content-type", "accept", "mcp-session-id"]) {
      const value = req.headers[key];
      if (typeof value === "string") headers.set(key, value);
    }
    const target = new URL(engine.url);
    const request = new URL(req.url!, target);
    target.pathname = request.pathname;
    target.search = request.search;
    const reply = await fetch(target, { method: req.method!, headers, redirect: "error", ...(body.length && { body }) });
    const send = (bytes: Uint8Array) => res.writeHead(reply.status, { "content-type": reply.headers.get("content-type")! }).end(bytes);
    if (reply.ok && req.url === "/v1/runtime/settings" && backend.budget.spent) {
      const settings = await reply.json();
      for (const kind of Object.keys(settings.media)) settings.media[kind] = { allowed: false, reason: "budget_spent" };
      return send(Buffer.from(JSON.stringify(settings)));
    }
    if (!reply.ok || req.url !== "/v1/runtime/visitors/turn") return send(new Uint8Array(await reply.arrayBuffer()));
    const result = await reply.json();
    const { turnMedia } = JSON.parse(body.toString());
    if (turnMedia === "available") result.available = backend.budget.spent ? [] : forms;
    else {
      backend.turns.push(result.answer);
      result.content = await parts(turnMedia, result.answer);
    }
    send(Buffer.from(JSON.stringify(result)));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return Object.assign(backend, { url: "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/mcp" });
}
