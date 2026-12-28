import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";

import { newThread, type Slot } from "../extension/lib/game.ts";
import { begin, enter } from "../extension/lib/live.ts";
import { readAnswer, type Json } from "../extension/lib/world.ts";
import { liveWorld } from "./fake-live-world.ts";
import { missingPostgres, world } from "./local-world.ts";

function guest(): Slot {
  let thread = newThread();
  return { get: () => thread, update(change) { thread = change(thread); } };
}

test("live and private admissions keep guidance when the first view fails", {
  skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed",
}, async t => {
  const { url } = await world(t, async () => new Response());
  const call = Client.prototype.callTool;
  const reason = "The clock is catching up.";
  const guidance = new Map<string, unknown>();
  t.mock.method(Client.prototype, "callTool", async function (this: Client, ...args: Parameters<typeof call>) {
    const result = await call.apply(this, args);
    const { name } = args[0];
    if (name !== "play_join" && name !== "play_start") return result;
    const answer = readAnswer(result as Json);
    guidance.set(name, answer.howTo);
    delete answer.may;
    answer.unobserved = { ok: false, error: "observation_failed", reason };
    return { content: [{ type: "text", text: JSON.stringify(answer) }], structuredContent: answer };
  });

  const started = await begin(url, guest(), 1, false);
  assert.equal(started.admitted, true);
  const live = guest();
  const joined = await enter(url, live);
  for (const [tool, reply] of [["play_start", started.reply], ["play_join", joined]] as const) {
    assert.ok(guidance.get(tool));
    assert.deepEqual([reply.ok, reply.error, reply.reason, reply.howTo], [false, "unobserved", reason, guidance.get(tool)]);
  }
  assert.equal(joined.newGuest, undefined);
  assert.equal(live.get().scene, null);
  assert.equal((await enter(url, live)).alreadyHere, true);

  // The engine no longer recognises the saved guest.
  live.update(thread => ({ ...thread, game: { ...thread.game!, token: "replaced" } }));
  const replacement = await enter(url, live);
  assert.equal(replacement.error, "unobserved");
  assert.equal(replacement.newGuest, "The world no longer knew them, so they came in as a new guest.");
  assert.deepEqual(replacement.howTo, guidance.get("play_join"));
});

test("a replacement guest keeps the new guest notice without a first view", async t => {
  const world = await liveWorld();
  t.after(() => world.close());
  const player = guest();
  await enter(world.url, player);
  world.guests[0]!.token = "replaced";
  world.next.push({ tool: "play_join", what: "unobserved" });
  assert.deepEqual(await enter(world.url, player), {
    newGuest: "The world no longer knew them, so they came in as a new guest.",
    howTo: "Look around, wait, or greet everyone.",
    since: [], ok: false, error: "unobserved", reason: "The clock is catching up.",
  });
  assert.equal((await enter(world.url, player)).alreadyHere, true);
  assert.equal(world.guests.length, 2);
});
