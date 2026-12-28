import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";

import { awayNews, type Destination } from "../extension/lib/away.ts";
import { cardFor, DEFAULT_CARD, showCard } from "../extension/lib/card.ts";
import { newThread, type Slot } from "../extension/lib/game.ts";
import { actLive, enter, news } from "../extension/lib/live.ts";
import { callTool, type Json } from "../extension/lib/world.ts";
import { missingPostgres, world } from "./local-world.ts";

const minute = 60_000;
const cards = { slow: { ...DEFAULT_CARD, pace: "Slow. Include what happened between messages." } };
const playing = z.object({ playing: z.array(z.object({
  id: z.string(), turn: z.looseObject({ round: z.number() }),
  players: z.array(z.object({ id: z.string(), name: z.string(), you: z.boolean() })),
  lastRound: z.unknown().optional(),
})).length(1) });
const planted = "starling-" + randomUUID();
const order = (gameId: string, exit: string) => ({
  kind: "game-orders", gameId, round: 1, orders: [{ type: "visitor.move", payload: { exit } }],
});

function channel(sender: string) {
  const player = { channel: "slow", sender, sure: "checked" } as const;
  const to: Destination = { session: "channel:" + player.channel, player };
  const instructions = showCard(cardFor(cards, to.session));
  const messages: unknown[] = [];
  let thread = newThread();
  const slot: Slot = { get: () => thread, update(change) { thread = change(thread); } };
  return { to, slot, messages, instructions };
}

test("a slow guest and a direct guest share a sealed round, a scene and private news", {
  // It waits thirteen real minutes for a reminder, so a change skips it. The nightly run and every release play it.
  skip: ["pull_request", "merge_group"].includes(process.env.GITHUB_EVENT_NAME ?? "") ? "runs nightly and in every release"
    : !process.env.CI && missingPostgres && "PostgreSQL is not installed",
  timeout: 14 * minute,
}, async (t) => {
  const slow = channel("Ada");
  const moved = channel("Ben");
  const posts: { to: Destination; words: string; at: number }[] = [];
  const records = new Map<string, string>();
  const { url, callback } = await world(t, (request) => away.receive(request));
  let tail = Promise.resolve();
  const away = awayNews({
    url, callback, secret: randomUUID(),
    store: { get: async (key) => records.get(key), set: async (key, value) => records.set(key, value) },
    exclusive(_, run) {
      const result = tail.then(run);
      tail = result.then(() => {}, () => {});
      return result;
    },
    async post(to, words) { posts.push({ to, words, at: Date.now() }); },
  });

  async function call(name: string, args: Json) {
    const reply = await callTool(url, name, args);
    assert.ok(reply.reached && !reply.value.error && reply.value.ok !== false, name + " failed");
    return reply.value;
  }
  const slowAnswers: Json[] = [];
  async function ask(name: string, args: Json = {}) {
    const answer = await call(name, { token: slow.slot.get().game!.token, ...args });
    slowAnswers.push(answer);
    return answer;
  }
  function committed(answer: Json) {
    assert.equal((answer.outcome as Json)?.status, "committed");
  }

  assert.match(slow.instructions, /Pace: Slow/);
  slow.messages.push(await enter(url, slow.slot));
  const guest = slow.slot.get().game!;
  assert.ok(guest?.guestId);
  const direct = await call("play_join", {});
  const play = (action: Json) => call("play_act", { token: direct.token, action });
  committed(await play({ kind: "game-start", game: "race" }));
  const games = async () => playing.parse(await call("play_games", { token: direct.token })).playing[0]!;
  const gathering = await call("play_games", { token: direct.token });
  const gameId = z.array(z.object({ id: z.string() })).parse(gathering.playing)[0]!.id;
  committed(await play({ kind: "game-invite", gameId, personaId: guest.guestId }));
  committed(await ask("play_act", { action: { kind: "game-join", gameId } }));
  const mine = async () => playing.parse(await ask("play_games")).playing[0]!;
  const game = await mine();
  assert.equal(game.turn.rule, "sealed");
  assert.equal(game.turn.round, 1);
  const me = game.players.find((p) => p.you)!;
  const other = game.players.find((p) => !p.you)!;
  assert.equal(me.id, guest.guestId);
  assert.equal(other.id, direct.personaId);

  // No intervening read on the slow channel. Its next message must include the missed speech.
  const warning = "Fog is rolling in.";
  committed(await play({ kind: "say", text: warning }));
  const caughtUp = await news(url, slow.slot);
  slow.messages.push(caughtUp);
  assert.ok((caughtUp.since as Json[]).some((item) => item.words === warning && item.who === other.name));

  const { pass } = await call("make_pass", { token: direct.token });
  assert.ok(typeof pass === "string");
  const carried = await call("use_pass", { pass });
  assert.equal(carried.personaId, other.id);
  assert.ok(typeof carried.token === "string" && carried.token !== direct.token);
  assert.match(moved.instructions, /Pace: Slow/);
  assert.equal((await away.choose(url, carried.token, moved.to, { action: "start", kinds: ["friend"] })).on, true);
  assert.equal((await away.choose(url, guest.token, slow.to, { action: "start", kinds: ["turn"] })).on, true);

  // Both seats must still owe orders when reminders fall due.
  const pending = (await games()).turn;
  assert.equal(pending.done, false);

  // The Worker considers a visitor away after ten minutes and sweeps once a minute.
  // Keep the reminder quiet through the first sweep, even across UTC midnight.
  const now = Math.floor(Date.now() / minute);
  const opens = (now + 12) * minute;
  const quietHours = { startMinute: now % 1440, endMinute: (now + 12) % 1440 };
  assert.deepEqual((await ask("news", { timeZone: "UTC", quietHours })).quietHours, quietHours);
  const reply = "The lamp is ready.";
  const said = await actLive(url, slow.slot, [{ do: "say: " + reply }]);
  slow.messages.push(said);
  assert.deepEqual(said.steps, [{ did: "say: " + reply }]);
  await wait(11 * minute, undefined, { signal: t.signal });
  for (let i = 0; posts.length < 2 && i < 30; i++) await wait(5000, undefined, { signal: t.signal });
  assert.equal(posts.length, 2);
  const reminder = posts.find((p) => p.to.player.sender === "Ada")!;
  const benPosts = posts.filter((p) => p.to.player.sender === "Ben");
  assert.deepEqual(reminder.to, slow.to);
  assert.ok(reminder.at >= opens);
  assert.match(reminder.words, /Round 1 of Race still waits for your orders/);
  assert.deepEqual(benPosts.map(({ to, words }) => ({ to, words })), [
    { to: moved.to, words: me.name + " said: " + reply },
  ]);

  const before = (await mine()).turn;
  committed(await play(order(gameId, planted)));
  assert.deepEqual((await games()).turn.yours, {
    private: true, orders: [{ type: "visitor.move", payload: { exit: planted, schemaVersion: 1 } }],
  });
  const waiting = (await mine()).turn;
  assert.equal(waiting.done, false);
  assert.deepEqual(waiting, before, "nobody can tell that another player has ordered");
  slow.messages.push(waiting);
  slow.messages.push(await news(url, slow.slot));
  assert.ok(!JSON.stringify([slowAnswers, slow.messages, posts]).includes(planted));

  committed(await ask("play_act", { action: order(gameId, "north") }));
  let settled = await mine();
  for (let i = 0; settled.turn.round === 1 && i < 20; i++) {
    await wait(500);
    settled = await mine();
  }
  assert.equal(settled.turn.round, 2);
  assert.deepEqual(settled.lastRound, {
    private: true, round: 1, closed: "everyone", participation: "ordered",
    outcomes: [{ kind: "move", result: "done", says: "Your move was carried out." }],
  });
  assert.deepEqual((await games()).lastRound, {
    private: true, round: 1, closed: "everyone", participation: "ordered",
    outcomes: [{ kind: "move", result: "refused", why: "There is no such exit here.",
      says: "Your move came to nothing: There is no such exit here." }],
  });
});
