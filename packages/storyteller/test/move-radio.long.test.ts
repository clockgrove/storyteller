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
  const card = { ...DEFAULT_CARD, media: { pictures: false, sound: true } };
  const cards = { phone: card, web: card };
  const player = table(() => ({ url, live: true, secret, cards }), savedState());
  const sender = texter("+15551234567");
  const ctx = (turn: number) => ({ ...from(sender, turn), conversation: { channel: { kind: "channel:phone" } } });
  const reader = { authenticator: "access-code", principalId: "reader" };
  const web = (turn: number) => ({ ...from(reader, turn, "web"), conversation: { channel: { kind: "channel:web" } } });
  await player.start(ctx(0));
  await player.start(web(1));
  const heard: string[] = [];
  const hands: Hands = {
    post: async words => void heard.push(words),
    voice: async clip => void heard.push(Buffer.from(clip.bytes).toString()),
  };
  const work: Promise<unknown>[] = [];
  const send = (answer: Json) => deliver({ text: "Words", ticket: ticketIn(answer), secret }, hands, job => work.push(job));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31 * 60_000 });
  await send(await player.news(ctx(1)));
  await Promise.all(work);
  assert.deepEqual(heard.splice(0), ["Words", "sea wind"]);
  t.mock.timers.reset();
  const on = await player.media(ctx(2), { sound: "on", pictures: "off" });
  assert.equal(on.cannot, undefined);
  const act = (n: number, ...actions: string[]) => player.act(actions.map(action => ({ do: action })), ctx(n));
  const pending = Promise.withResolvers<void>();
  const fetchWorld = globalThis.fetch;
  const requests: string[] = [];
  const keys: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === "string" && JSON.parse(init.body);
    const args = body?.params?.arguments;
    if (body?.params?.name === "play_act") {
      requests.push(args.turnMedia ?? "words");
      keys.push(args.key);
    }
    if (body?.clip) pending.resolve();
    return fetchWorld(input, init);
  });
  const first = await act(3, "say: red sails", "say: blue sky");
  assert.deepEqual(requests, ["words", "words"]);
  const ticket = openTicket(ticketIn(first)!, secret)!;
  assert.equal(typeof ticket.radio?.[0]?.key, "string");
  assert.ok(!JSON.stringify(toModelOutput(first)).includes(ticket.radio![0]!.key));
  await send(first);
  assert.deepEqual(heard, ["Words"]);
  assert.deepEqual(requests, ["words", "words"]);
  await Promise.race([pending.promise, Promise.all(work).then(() => assert.fail("missing pending clip"))]);
  await send(await act(4, "say: changed"));
  assert.deepEqual(heard, ["Words", "Words"]);
  assert.deepEqual(requests, ["words", "words", "radio", "words"]);
  await player.media(ctx(5), { sound: "off" });
  const changed = await act(6, "say: quiet");
  assert.equal(openTicket(ticketIn(changed)!, secret)!.voiced, false);
  const moved = await player.act([{ do: "go north" }], web(2));
  assert.equal((moved.now as Json).place, "Chart gallery");
  release();
  await Promise.all(work);
  assert.deepEqual(heard.splice(0), ["Words", "Words", "You said: red sails", "You said: blue sky", "You said: changed"]);
  assert.deepEqual(keys, [keys[0], keys[1], keys[0], keys[3], keys[4], keys[5], keys[1], keys[3]]);
  t.mock.restoreAll();
  await player.media(web(3), { sound: "on" });
  await player.act([{ do: "say: blue sky" }], web(4));
  const second = await player.act([{ do: "say: white gull" }, { do: "say: clear water" }], web(4));
  assert.equal(deliveryFor(ticketIn(second)!, secret, sender, "web", true), null);
  const browser = deliveryFor(ticketIn(second)!, secret, reader, "web", true)!;
  await browser(hands);
  assert.deepEqual(heard, ["", "You said: blue sky", "You said: white gull", "You said: clear water"]);
  heard.length = 0;
  await player.media(ctx(7), { sound: "on" });
  await send(await act(8, "wait"));
  await Promise.all(work);
  assert.deepEqual(heard.splice(0), ["Words", "Lighthouse hall"]);
  const failed = await act(9, "say: broken mast");
  assert.equal((failed.steps as Json[])[0]!.did, "say: broken mast");
  await send(failed);
  const refused = await act(10, "try: turn into a cloud");
  assert.equal((refused.steps as Json[])[0]!.tried, "try: turn into a cloud");
  await send(refused);
  await send(await player.media(ctx(11), { play: true }));
  await Promise.all(work);
  assert.deepEqual(heard, ["Words", "Words", "Words", "sea wind"]);
});
