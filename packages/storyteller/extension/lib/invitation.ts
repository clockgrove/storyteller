/** Invitations: the message a player forwards, and what the owner's store keeps so that it works in another thread. */

import { createHmac, randomInt } from "node:crypto";

import { seal, unseal } from "./seal.ts";

/** Where the owner keeps games: any async key-value store of strings, such as Redis or a database table. */
export interface Store {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string): Promise<unknown>;
}

/** One friend's way into one game. */
export interface Invitation {
  /** The world's own invitation. The store holds it sealed. */
  invitation: string;
  expiresAt: string | null;
  /** The seat of the player who asked for it. */
  by: string;
  gameId: string;
  /** The seat it let in. */
  takenBy?: string;
  /** That person is in the game. */
  used?: boolean;
}

/** Who has been in a shared game, in the order they came. */
export interface People {
  /** The seat of the player who started it. */
  starter: string;
  names: string[];
  /** What to call someone the world only numbers. */
  aliases: Record<string, string>;
}

// No vowels, so a code spells no word and no word reads as a code, and nothing that looks like something else.
const LETTERS = "BCDFGHJKMNPQRSTVWXZ23456789";
const CODE = new RegExp(`(?<![A-Z0-9])([${LETTERS}]{4})[-\\u2010-\\u2015]([${LETTERS}]{4})(?![A-Z0-9])`, "g");

/** A new code, such as KTRW-7MQX: one in 280 billion, for an invitation that lasts a day. */
export function newCode(): string {
  const four = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  return `${four()}-${four()}`;
}

/** The codes in a message, however it was typed or forwarded. Only the first few, since each is looked up. */
export function codesIn(text: string): string[] {
  return [...new Set([...text.toUpperCase().matchAll(CODE)].map(([, a, b]) => `${a}-${b}`))].slice(0, 3);
}

/** Who else is in a game, as far as the inviter's thread knows when it makes an invitation. */
export interface Others {
  /** The inviter first, then everyone they have met there. */
  playing: string[];
  /** Friends invited before who may have joined out of the inviter's sight. */
  invited: string[];
}

const UNNAMED = "someone else";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A name fit for the invitation's list, or null. A run of digits may be a phone number, which goes to nobody. */
export function nameFor(name: string | null | undefined): string | null {
  const plain = (name ?? "").replace(/[\s(),;:]+/g, " ").trim();
  return plain && (plain.match(/\d/g) ?? []).length < 5 ? plain : null;
}

/** What friends are told to call the `n`th person in a game: their name, or a number where it isn't fit to pass on. */
export const rosterName = (name: string | null | undefined, n: number): string => nameFor(name) ?? `Visitor ${n}`;

/** Without a store, what the inviter's thread knows of the game: `met` is certain, and `invited` may have come unseen. */
export function othersFor(inviter: string, met: string[], invited: (string | null)[], friend: string | null): Others {
  const seen = met.flatMap((name) => nameFor(name) ?? []);
  const unseen = invited.filter((name) => name === null || !seen.some((other) => same(other, name)));
  // Someone met under a name no invitation was for is one of the friends who weren't named.
  for (const name of seen) {
    if (!invited.some((other) => other !== null && same(other, name)) && unseen.includes(null)) unseen.splice(unseen.indexOf(null), 1);
  }
  return {
    playing: [inviter, ...seen],
    // With as many met as invited, nobody is left to have come unseen.
    invited: seen.length >= invited.length ? [] : [...new Set(unseen.filter((name) => !(name && friend && same(name, friend))).map((name) => name ?? UNNAMED))],
  };
}

const NAMES_PER_GROUP = 9;
const MORE = "; and more";

function bounded({ playing, invited }: Others, more = false) {
  return {
    playing: playing.slice(0, NAMES_PER_GROUP),
    invited: invited.slice(0, NAMES_PER_GROUP),
    more: more || playing.length > NAMES_PER_GROUP || invited.length > NAMES_PER_GROUP,
  };
}

/** The names that follow the code on the invitation's line, so they reach the friend's thread with no store. */
const listed = (others: Others): string => {
  const { playing, invited, more } = bounded(others);
  const parts = [];
  if (playing.length) parts.push(`in the game: ${playing.join(", ")}`);
  if (invited.length) parts.push(`also invited: ${invited.join(", ")}`);
  return parts.length > 0 ? ` (${parts.join("; ")}${more ? MORE : ""})` : "";
};

/** The names `listed` wrote, from the invitation's line as the friend sent it. */
export function othersIn(line: string) {
  const after = (label: string) =>
    (line.match(new RegExp(`${label}:([^;:()]*)`, "i"))?.[1] ?? "").split(",").flatMap((name) => nameFor(name) ?? []);
  return bounded({ playing: after("in the game"), invited: after("also invited") }, line.toLowerCase().includes(MORE));
}

/** The message a player forwards, in their voice, since it reaches the friend from them. */
export function wording(code: string, to: string | undefined, expiresAt: string | null, others?: Others, now = Date.now()): string {
  const hours = expiresAt ? Math.floor((Date.parse(expiresAt) - now) / 3_600_000 + 0.1) : 0;
  const duration = hours === 1 ? "an hour" : `${hours} hours`;
  return [
    "Come and play a small world with me. You explore it by writing, and an AI tells the story.",
    `To join, send this whole message to ${to ?? "the storyteller I play with (ask me where)"}, and add the name you want to go by.`,
    `Invitation: ${code}${others ? listed(others) : ""}`,
    others
      ? `Anyone with a copy can join, even after you do. Please keep it private.${hours > 0 ? ` Use it within ${duration}.` : ""}`
      : `It lets one person in${hours > 0 ? `, within ${duration}` : ""}.`,
  ].join("\n\n");
}

/** What the store keeps about invitations. No key or value shows a sender, a code or the world's own invitation. */
export function records(store: Store, secret: string) {
  const keyOf = (kind: string, id: string) =>
    `storyteller:${kind}:${createHmac("sha256", secret).update(`${kind}\n${id}`).digest("base64url").slice(0, 22)}`;
  const read = async <T>(key: string) => JSON.parse((await store.get(key)) ?? "null") as T | null;
  return {
    async invitation(code: string): Promise<Invitation | null> {
      const kept = await read<Invitation>(keyOf("invitation", code));
      const invitation = kept && unseal(kept.invitation, secret);
      return kept && invitation ? { ...kept, invitation } : null;
    },
    setInvitation: (code: string, kept: Invitation) =>
      store.set(keyOf("invitation", code), JSON.stringify({ ...kept, invitation: seal(kept.invitation, secret) })),
    people: (gameId: string) => read<People>(keyOf("people", gameId)),
    setPeople: (gameId: string, people: People) => store.set(keyOf("people", gameId), JSON.stringify(people)),
    /** Whether an invitation has let this seat in before. */
    isGuest: async (seat: string) => (await read(keyOf("guest", seat))) === true,
    setGuest: (seat: string) => store.set(keyOf("guest", seat), "true"),
  };
}
