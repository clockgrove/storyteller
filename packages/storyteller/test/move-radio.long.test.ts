import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_CARD } from "../extension/lib/card.ts";
import { deliver, deliveryFor, ticketIn, type Hands } from "../extension/lib/media.ts";
import { table } from "../extension/lib/table.ts";
import { openTicket, toModelOutput } from "../extension/lib/ticket.ts";
import type { Json } from "../extension/lib/world.ts";
import { from, savedState, texter } from "./fake-world.ts";
import { world } from "./local-world.ts";

test("move radio follows the lighthouse reply on phone and browser", async t => {
  const { url, release } = await world(t, async () => new Response(), false, undefined, undefined, true);
  const secret = "a secret of the owner's own";
  const cards = { phone: { ...DEFAULT_CARD, media: { pictures: false, sound: true } } };
  const player = table(() => ({ url, live: true, secret, cards }), savedState());
  const sender = texter("+15551234567");
  const ctx = (turn: number) => ({ ...from(sender, turn), conversation: { channel: { kind: "channel:phone" } } });
  await player.start(ctx(1));
  const on = await player.media(ctx(2), { sound: "on", pictures: "off" });
  assert.equal(on.cannot, undefined);
  const act = (n: number, ...actions: string[]) => player.act(actions.map(action => ({ do: action })), ctx(n));
  const first = await act(3, "say: red sails");
  const heard: string[] = [];
  const hands: Hands = {
    post: async words => void heard.push(words),
    voice: async clip => void heard.push(Buffer.from(clip.bytes).toString()),
  };
  const work: Promise<unknown>[] = [];
  const send = (answer: Json) => deliver({ text: "Words", ticket: ticketIn(answer), secret }, hands, job => work.push(job));
  const ticket = openTicket(ticketIn(first)!, secret)!;
  assert.equal(typeof ticket.radio?.[0], "string");
  assert.ok(!JSON.stringify(toModelOutput(first)).includes(String(ticket.radio![0])));
  await send(first);
  assert.deepEqual(heard, ["Words"]);
  await act(4, "say: blue sky");
  const second = await act(4, "say: white gull", "say: clear water");
  release();
  await Promise.all(work);
  assert.deepEqual(heard, ["Words", "You said: red sails"]);
  const browser = deliveryFor(ticketIn(second)!, secret, sender, "chat-1", true)!;
  await browser(hands);
  assert.deepEqual(heard.slice(2), ["", "You said: blue sky", "You said: white gull", "You said: clear water"]);
  heard.length = 0;
  const refused = await act(5, "try: turn into a cloud");
  assert.equal(typeof (refused.steps as Json[])[0]!.impossible, "string");
  await send(refused);
  await send(await player.media(ctx(6), { play: true }));
  await Promise.all(work);
  assert.deepEqual(heard, ["Words", "Words", "sea wind"]);
});
