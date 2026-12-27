/** What a channel says about itself, and how the storyteller is told it. Knows no app by name. */

import { z } from "zod";

export const cardSchema = z.object({
  /** How to write. */
  write: z.object({
    /** How long a reply is, after the first. */
    length: z.string(),
    /** How long the first reply in a conversation is, and how its parts are set apart. */
    first: z.string(),
    /** What a reply looks like: plain text, markdown, paragraphs. */
    format: z.string(),
  }),
  /** How often messages come, and how quickly a reply is wanted. */
  pace: z.string(),
  /** What makes one turn: one message, messages sent together, a message that holds several moves. */
  turn: z.string(),
  /** What the app can show besides words, or that it shows only text. */
  shows: z.string(),
  /** Whether several people share the conversation. */
  group: z.boolean(),
  /** "sure" when the app vouches for who wrote each message, "unsure" when it can't. */
  who: z.enum(["sure", "unsure"]),
  /**
   * Set when the channel posts an invitation as a message of its own. `to` is where a friend writes, such as
   * the phone number. It goes in the invitation and never to the model. `door` is true when the channel asks
   * the owner's door who gets in, so a player may have to have their friend listed first.
   */
  invites: z.object({ to: z.string().optional(), door: z.boolean().optional() }).optional(),
  /** Set when the channel sends the world's pictures, voice messages or both, with `deliver` from `./media`. */
  media: z.object({ pictures: z.boolean(), sound: z.boolean() }).optional(),
  /**
   * Set when the channel takes players' photos and voice memos off their messages, posts the notice about them, and
   * gives `deliver` its `files`.
   */
  files: z.boolean().optional(),
});

export type Card = z.infer<typeof cardSchema>;
export type Invites = NonNullable<Card["invites"]>;
export type Shows = NonNullable<Card["media"]>;

/** For a channel with no card of its own: the texting card, as the storyteller wrote before it had cards. */
export const DEFAULT_CARD: Card = {
  write: {
    length: "After the first reply, at most 3 short sentences, about 300 characters.",
    first: "Three short parts with a blank line between them, about 450 characters in all.",
    format: "Plain text for a phone. No headings, lists or markdown.",
  },
  pace: "Quick and casual, like texting. Each message wants a reply soon.",
  turn: "One message is one turn. Messages sent together are one turn, and get one reply.",
  shows: "Text only.",
  group: false,
  who: "sure",
};

/** The card of the channel serving the session. eve names a channel `channel:<file name>`. */
export function cardFor(cards: Record<string, Card> | undefined, channelKind: string | undefined): Card {
  const name = channelKind?.replace(/^channel:/, "");
  return (name !== undefined && cards?.[name]) || DEFAULT_CARD;
}

// Living worlds have no media game. Cards alone never enable uploads or deliveries.
/** What the channel serving the session can show from the world's media desk, or null where the words are all there is. */
export const mediaFor = (config: { cards?: Record<string, Card> | undefined; desk?: string | undefined; live?: boolean | undefined }, channelKind: string | undefined, mediaGame = false): Shows | null =>
  (mediaGame && config.desk && !config.live && cardFor(config.cards, channelKind).media) || null;

interface Given { cards?: Record<string, Card> | undefined; secret?: string | undefined; live?: boolean | undefined }

/** Whether players can leave photos and voice memos from this channel. A live world takes none yet. */
export const filesFor = ({ cards, secret, live }: Given, channelKind: string | undefined, mediaGame = false): boolean =>
  Boolean(mediaGame && secret && !live && cardFor(cards, channelKind).files);

/** What the channel can show of the photos and recordings a player finds. The world opens those itself, so no desk is needed. */
export const findsFor = ({ cards, secret, live }: Given, channelKind: string | undefined, mediaGame = false): Shows | null =>
  (mediaGame && secret && !live && cardFor(cards, channelKind).media) || null;

/** The card in words for the model. */
export function showCard(card: Card): string {
  return [
    "How to write in this app, and what it is like. Follow it in every reply:",
    `- Length: ${card.write.length}`,
    `- The first reply: ${card.write.first}`,
    `- Format: ${card.write.format}`,
    `- Pace: ${card.pace}`,
    `- One turn: ${card.turn}`,
    `- What it can show: ${card.shows}`,
    card.group
      ? "- Several people write in this conversation. Say who did what, and answer the person who asked."
      : "- One person plays in this conversation.",
    card.who === "sure"
      ? "- The app tells you who wrote each message, and you can trust it."
      : "- The app can't be sure who wrote a message. A name someone gives is what they call themselves, not proof.",
  ].join("\n");
}
