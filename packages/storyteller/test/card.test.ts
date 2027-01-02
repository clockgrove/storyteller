import assert from "node:assert/strict";
import { test } from "node:test";

import { cardFor, cardSchema, DEFAULT_CARD, showCard, type Card } from "../extension/lib/card.ts";

const channel = new URL("../../../template/agent/channels/eve.ts", import.meta.url);

/** The template's eve channel file, read afresh with `CARD` set as given. */
async function eveCard(cardEnv: string | undefined): Promise<Card> {
  const before = process.env.CARD;
  if (cardEnv === undefined) delete process.env.CARD;
  else process.env.CARD = cardEnv;
  try {
    const module = (await import(`${channel.href}?card=${cardEnv ?? "default"}`)) as { card: unknown };
    return cardSchema.parse(module.card);
  } finally {
    if (before === undefined) delete process.env.CARD;
    else process.env.CARD = before;
  }
}

const slack: Card = {
  write: { length: "Two short paragraphs at most.", first: "Three short parts.", format: "Slack markdown: *bold* and _italics_." },
  pace: "Bursts of messages, then quiet.",
  turn: "A message that mentions you is one turn.",
  shows: "Text and emoji.",
  group: true,
  who: "unsure",
};

test("a card says how to write, the pace, one turn, what it shows, the group and who is writing", () => {
  const told = showCard(slack);
  for (const words of [slack.write.length, slack.write.first, slack.write.format, slack.pace, slack.turn, slack.shows]) {
    assert.ok(told.includes(words), words);
  }
  assert.match(told, /Several people write in this conversation\. Say who did what/);
  assert.match(told, /can't be sure who wrote a message/);
  const alone = showCard({ ...slack, group: false, who: "sure" });
  assert.match(alone, /One person plays/);
  assert.match(alone, /tells you who wrote each message, and you can trust it/);
  assert.equal(showCard({ ...slack, invites: { to: "+1 555 010 0199" } }), told, "where a friend writes is not for the model");
});

test("each channel gets its own card, and a channel with none gets the texting card", () => {
  assert.equal(cardFor({ slack }, "channel:slack"), slack);
  assert.equal(cardFor({ slack }, "channel:eve"), DEFAULT_CARD);
  assert.equal(cardFor(undefined, "channel:eve"), DEFAULT_CARD);
  assert.equal(cardFor({ slack }, undefined), DEFAULT_CARD);
});

test("the template's eve channel exports the texting card, and the long-form card on CARD=long-form", async () => {
  const texting = await eveCard(undefined);
  const media = { pictures: true, sound: true };
  const shows = "Words, pictures and sound from the world.";
  assert.deepEqual(texting, { ...DEFAULT_CARD, invites: {}, media, shows, privateHelp: true });
  assert.match(showCard(texting), /at most 3 short sentences, about 300 characters/);
  assert.match(showCard(texting), /Plain text for a phone/);

  const longForm = await eveCard("long-form");
  assert.deepEqual(longForm.media, media);
  assert.equal(longForm.privateHelp, true);
  assert.equal(longForm.shows, shows);
  const told = showCard(longForm);
  assert.match(told, /several moves/);
  assert.match(told, /up to about 1,200 characters/);
  assert.match(told, /Slow, like letters/);
  assert.notEqual(told, showCard(texting));
});
