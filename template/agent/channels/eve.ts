import { localDev, vercelOidc } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";

import { playerFrom } from "../../lib/access.ts";

/** Texting: short, quick replies, one move or a few per message. */
const texting = {
  write: {
    length: "After the first reply, at most 3 short sentences, about 300 characters.",
    first: "Three short parts with a blank line between them, about 450 characters in all.",
    format: "Plain text for a phone. No headings, lists or markdown.",
  },
  pace: "Quick and casual, like texting. Each message wants a reply soon.",
  turn: "One message is one turn. Messages sent together are one turn, and get one reply.",
  shows: "Words, pictures and sound from the world.",
  media: { pictures: true, sound: true },
  group: false,
  privateHelp: true,
  who: "sure" as const,
  // The chat page shows an invitation apart from the reply.
  invites: {},
};

/** Slow, long-form play, like letters: each message can hold several moves. */
const longForm = {
  write: {
    length: "A few paragraphs, up to about 1,200 characters. Tell every move they asked for, in their order.",
    first: "Three paragraphs with a blank line between them, up to about 900 characters in all.",
    format: "Plain text in paragraphs, with a blank line between them. No headings, lists or markdown.",
  },
  pace: "Slow, like letters. The next message may come hours later, so each reply says where they are now.",
  turn: "One message is one turn, and it often holds several moves. Do them all, in their order, before the one reply.",
  shows: "Words, pictures and sound from the world.",
  media: { pictures: true, sound: true },
  group: false,
  privateHelp: true,
  who: "sure" as const,
  invites: {},
};

/** What this channel can do, for the storyteller. `CARD=long-form` plays it slowly instead, as the eval does. */
export const card = process.env.CARD === "long-form" ? longForm : texting;

export default eveChannel({
  auth: [
    // Players who entered the access code.
    (request: Request) => {
      const player = playerFrom(request.headers.get("cookie"));
      return player
        ? { authenticator: "access-code", principalId: player, principalType: "user", attributes: {} }
        : null;
    },
    vercelOidc(),
    localDev(),
  ],
  // Each message waits its turn, so nobody's action is changed halfway.
  turnPolicy: "queue",
});
