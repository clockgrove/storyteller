import { door, whoGetsIn, type Answer } from "@clockgrove/storyteller/door";

import { ownersStore } from "./store.ts";
import { LIVE } from "./world.ts";

/**
 * Who gets in by text: `listed` (the numbers in PLAYERS), `invited` (those, and anyone a player invites, which
 * needs a store) or `anyone`. Set WHO_CAN_PLAY. Unset, or anything else, means `listed`.
 */
export const WHO = whoGetsIn(process.env.WHO_CAN_PLAY);

export const SPENT = "That invitation has already been used or has run out. Ask your friend for a new one.";

/** Asked in a channel's `onMessage`, before any model or saved chat sees the message. `name` is the sender's phone number. */
export const atTheDoor = (sender: { authenticator: string; principalId: string }, name: string, text: string): Promise<Answer> =>
  door(
    { who: WHO, listed: (process.env.PLAYERS ?? "").split(","), store: ownersStore(), secret: process.env.STORYTELLER_SECRET || undefined, live: LIVE },
    { sender, name, text },
  );
