/** Decides who gets in, in a channel's message hook, before any session or model sees the message. */

import { codesIn, records, type Store } from "./invitation.ts";
import { playerOf, seatOf, type Sender } from "./player.ts";

export type { Store };

/** Only people the owner listed, those and whoever a player invited, or everyone. */
export const WHO_GETS_IN = ["listed", "invited", "anyone"] as const;
export type WhoGetsIn = (typeof WHO_GETS_IN)[number];

export interface DoorConfig {
  readonly who: WhoGetsIn;
  /** The people the owner listed, as the channel names them, such as phone numbers. */
  readonly listed: readonly string[];
  /** The same store and secret the extension has. Without them, nobody can be let in by invitation. */
  readonly store?: Store | undefined;
  readonly secret?: string | undefined;
  /** The world is a live place, as in the extension's own `live`. It has no invitations, so no code lets anyone in. */
  readonly live?: boolean | undefined;
}

/** `spent` is for someone whose invitation was real but is used or out of date. They are not in. */
export type Answer = "in" | "out" | "spent";

/** The setting as the owner wrote it. Anything else, or nothing, is the strictest. */
export const whoGetsIn = (written: string | undefined): WhoGetsIn =>
  WHO_GETS_IN.find((who) => who === written?.trim().toLowerCase()) ?? "listed";

/** A phone number is the same however it is spaced. */
const plain = (name: string) => name.trim().toLowerCase().replace(/[\s().-]/g, "");

export async function door(config: DoorConfig, message: { sender: Sender; name: string; text: string }): Promise<Answer> {
  const { who, listed, store, secret, live } = config;
  if (who === "anyone") return "in";
  const name = plain(message.name);
  if (name && listed.some((other) => plain(other) === name)) return "in";
  if (who !== "invited" || !store || !secret || secret.length < 16 || !message.sender.principalId) return "out";
  const seat = seatOf(playerOf(message.sender), secret);
  const book = records(store, secret);
  try {
    if (await book.isGuest(seat)) return "in";
    let answer: Answer = "out";
    for (const code of live ? [] : codesIn(message.text)) {
      const found = await book.invitation(code);
      if (!found) continue;
      const late = found.expiresAt !== null && Date.parse(found.expiresAt) <= Date.now();
      if (late || found.used || (found.takenBy && found.takenBy !== seat)) {
        answer = "spent";
        continue;
      }
      await book.setInvitation(code, { ...found, takenBy: seat });
      await book.setGuest(seat);
      return "in";
    }
    return answer;
  } catch {
    // The store's error is dropped: it can quote the key or the record. Nobody gets in on a doubt.
    console.error("The storyteller's store could not be read, so a message from someone not listed was held back.");
    return "out";
  }
}
