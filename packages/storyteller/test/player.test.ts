import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { z } from "zod";

import { NOBODY, playerOf, seatOf } from "../extension/lib/player.ts";
import { table } from "../extension/lib/table.ts";
import act from "../extension/tools/act.ts";
import invite from "../extension/tools/invite.ts";
import join from "../extension/tools/join.ts";
import look from "../extension/tools/look.ts";
import more from "../extension/tools/more.ts";
import nothingToDo from "../extension/tools/nothing_to_do.ts";
import start from "../extension/tools/start.ts";
import { fakeWorld, from, savedState, slack, texter, type FakeWorld } from "./fake-world.ts";

let world: FakeWorld;
before(async () => void (world = await fakeWorld()));
after(() => world.close());

test("a player is the channel, the sender it checked, and how sure it is", () => {
  assert.deepEqual(playerOf(slack("U1")), { channel: "slack-webhook", sender: "slack:T01:U1", sure: "checked" });
  assert.deepEqual(playerOf({ authenticator: "access-code", principalId: "p-1" }), { channel: "access-code", sender: "p-1", sure: "checked" });
  assert.deepEqual(playerOf({ authenticator: "local-dev", principalId: "dev" }), { channel: "local-dev", sender: "dev", sure: "device" });
  assert.deepEqual(playerOf({ authenticator: "made-up", principalId: "x" }), { channel: "made-up", sender: "x", sure: "unchecked" });
  assert.equal(playerOf(null), NOBODY);
  // The same sender on another channel is another player, and a seat never shows the sender.
  const seat = seatOf(playerOf(texter("+15551234567")), "secret");
  assert.notEqual(seat, seatOf(playerOf({ authenticator: "linq-message", principalId: "twilio:+15551234567" }), "secret"));
  assert.doesNotMatch(seat, /5551234567/);
});

test("each sender eve recorded plays their own game in a shared thread", async () => {
  const saved = savedState();
  const players = table(() => ({ url: world.url }), saved);
  const [ann, bo] = [slack("ANN"), slack("BO")];
  await players.start(from(ann, 0));
  await players.start(from(bo, 1));
  assert.equal(world.games.length, 2, "two players, two games");
  const [annGame, boGame] = world.games;
  world.calls.length = 0;
  await players.act([{ do: "take rock" }], from(bo, 2));
  await players.call("look", {}, from(ann, 3));
  assert.deepEqual(world.calls.map((call) => [call.name, call.arguments.token]),
    [["play_look", boGame!.token], ["play_act", boGame!.token], ["play_look", annGame!.token]]);
  const seats = Object.keys(saved.kept.seats);
  assert.equal(seats.length, 2);
  assert.ok(seats.every((seat) => /^[\w-]{22}$/.test(seat)), "saved under a hash, never the sender");
});

test("no tool lets the model name a player: the player comes only from eve's record", async () => {
  const dynamic = Object.getOwnPropertySymbols(more).find((symbol) => symbol.description === "eve.dynamic")!;
  const offered = await (more as unknown as Record<symbol, (ctx: object) => Promise<Record<string, { inputSchema: z.ZodType }>>>)[dynamic]!({
    session: { id: "chat-1" }, memo: () => Promise.resolve(["play_recap", "play_why", "play_hint", "play_games", "play_undo", "play_join", "play_leave"]),
  });
  const tools = { act, invite, join, look, start, nothing_to_do: nothingToDo, ...offered };
  assert.deepEqual(Object.keys(tools).sort(), ["act", "games", "hint", "invite", "join", "leave", "look", "nothing_to_do", "recap", "return", "start", "undo", "why"]);
  const fields = (schema: unknown): string[] => {
    if (Array.isArray(schema)) return schema.flatMap(fields);
    if (typeof schema !== "object" || schema === null) return [];
    const { properties, ...rest } = schema as Record<string, unknown>;
    const own = properties && typeof properties === "object" ? Object.keys(properties) : [];
    return [...own, ...Object.values(properties ?? {}).flatMap(fields), ...Object.values(rest).flatMap(fields)];
  };
  for (const [name, tool] of Object.entries(tools)) {
    for (const field of fields(z.toJSONSchema(tool.inputSchema as z.ZodType))) {
      assert.doesNotMatch(field, /player|sender|user|principal|who|person|channel|auth|seat|phone/i, `${name} takes ${field}`);
    }
  }
});
