import assert from "node:assert/strict";
import { test } from "node:test";

import { emptySessionView } from "eve/events";
import { inviteEvents } from "../../../template/lib/invite.ts";
import { DEFAULT_CARD } from "../extension/lib/card.ts";
import { helpFor } from "../extension/lib/referral.ts";
import { table } from "../extension/lib/table.ts";
import { toModelOutput } from "../extension/lib/ticket.ts";
import { liveWorld } from "./fake-live-world.ts";
import { from, savedState, slack } from "./fake-world.ts";

const ada = slack("Ada");
const bo = slack("Bo");
const text = "  Private words.\nSecond line.  ";
const resource = "https://example.org/help or +1 555 010 0199";
const move = (name: string) => ({ do: name });

test("private help survives keyed replay and a later failure, once per turn", async t => {
  const world = await liveWorld([{ text, resource }, null, { text }, { text }]);
  t.after(world.close);
  const saved = savedState();
  const cards = { slack: { ...DEFAULT_CARD, group: true, privateHelp: true } };
  const player = table(() => ({ url: world.url, live: true, cards }), saved);
  const turn = { ...from(ada, 3), conversation: { channel: { kind: "channel:slack" } } };
  await player.start(from(ada, 1));
  await player.start(from(bo, 2));
  world.next.push({ tool: "play_act", what: "lose-answer" });
  const result = await player.act([move("say: Hello"), move("go west")], turn);
  const calls = world.calls.filter(call => call.name === "play_act");
  assert.equal(calls.length, 3);
  assert.ok(calls[0]!.arguments.key);
  assert.equal(calls[0]!.arguments.key, calls[1]!.arguments.key);
  assert.match(JSON.stringify(result.steps), /no-exit|no way through/i);
  const ticket = String(result.helpTicket);
  assert.equal(helpFor(ticket, undefined, ada, "chat-1"), text + "\n\n" + resource);
  assert.equal(helpFor(ticket, undefined, bo, "chat-1"), null);
  assert.equal(helpFor(ticket, undefined, ada, "elsewhere"), null);
  const model = JSON.stringify(toModelOutput(result));
  assert.match(model, /already been given privately.*kindly.*repeat.*contradict.*scene.*obstacle/);
  assert.ok(!model.includes(ticket));
  const again = await player.act([move("wait")], turn);
  assert.equal(again.helpTicket, undefined);
  const news = await player.news(from(bo, 4));
  assert.match(JSON.stringify(news), /Hello/);
  assert.equal(news.helpTicket, undefined);
  assert.doesNotMatch(JSON.stringify({ result, news, state: saved.kept }), /Private words|example\.org/);
  assert.ok((await player.act([move("wait")], from(ada, 5))).helpTicket);
});

test("a channel without a help handler makes no delivery claim", async t => {
  const world = await liveWorld([{ text }]);
  t.after(world.close);
  const player = table(() => ({ url: world.url, live: true }), savedState());
  await player.start(from(ada, 1));
  const result = await player.act([move("wait")], from(ada, 2));
  assert.equal(result.helpGiven, undefined);
  assert.doesNotMatch(JSON.stringify(toModelOutput(result)), /already been given|Private words|helpTicket/);
});

test("absent and partial help preserve ordinary play and every supplied field", async t => {
  const world = await liveWorld([null, {}, { resource }, { text }]);
  t.after(world.close);
  const player = table(() => ({ url: world.url, live: true }), savedState());
  await player.start(from(ada, 1));
  const play = (turn: number) => player.act([move("wait")], from(ada, turn));
  const normal = await play(2);
  assert.equal(normal.helpTicket, undefined);
  assert.deepEqual(await play(3), normal);
  for (const [turn, expected] of [[4, resource], [5, text]] as const) {
    const { helpTicket, helpGiven, ...story } = await play(turn);
    assert.deepEqual(story, normal);
    assert.equal(helpFor(String(helpTicket), undefined, ada, "chat-1"), expected);
  }
});

test("a disabled store still delivers help to the same browser only", async t => {
  const world = await liveWorld([{ text }]);
  t.after(world.close);
  const sender = { authenticator: "access-code", principalId: "player-one" };
  const player = table(() => ({ url: world.url, live: true }), savedState());
  await player.start(from(sender, 1));
  const { helpTicket } = await player.act([move("wait")], from(sender, 2));
  assert.equal(helpFor(String(helpTicket), "short", sender, "chat-1"), text);
  assert.equal(helpFor(String(helpTicket), "short", { ...sender, principalId: "player-two" }, "chat-1"), null);
});

test("shared Slack help goes only to the authenticated user", async t => {
  const world = await liveWorld([{ text, resource }]);
  t.after(world.close);
  const cards = { slack: { ...DEFAULT_CARD, group: true, privateHelp: true } };
  const player = table(() => ({ url: world.url, live: true, cards, secret: process.env.STORYTELLER_SECRET }), savedState());
  const sender = { ...ada, principalType: "user", attributes: { user_id: "UADA" } };
  const ctx = { ...from(sender, 1), conversation: { channel: { kind: "channel:slack" } } };
  await player.start(ctx);
  const output = await player.act([move("wait")], { ...ctx, ...from(sender, 2) });
  const sent: string[][] = [];
  const thread = {
    post: async (words: string) => sent.push(["public", words]),
    postEphemeral: async (user: string, words: string) => sent.push([user, words]),
  };
  const settled = inviteEvents["call.settled"];
  const session = { id: "chat-1", auth: { current: sender } } as Parameters<typeof settled>[1]["session"];
  await settled({ data: { callId: "act", output } }, { channel: { thread }, view: emptySessionView(), session });
  assert.deepEqual(sent, [["UADA", text + "\n\n" + resource]]);
});
