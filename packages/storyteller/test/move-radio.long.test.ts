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
  const { url } = await world(t, async () => new Response(), false, undefined, undefined, true);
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
  const send = async (answer: Json) => {
    await deliver({ text: "Words", ticket: ticketIn(answer), secret }, hands, job => work.push(job));
    await Promise.all(work);
  };
  await send(first);
  assert.deepEqual(heard, ["Words", "red sails"], JSON.stringify(first.steps));
});
