/**
 * What a turn's pictures, sound and files are to be, handed from the storyteller's tools to the channel. It holds the
 * world's own answers, its media pass and, for files, the game's token, so it is sealed, and the model never sees it.
 */

import { deflateRawSync, inflateRawSync } from "node:zlib";

import { seal, unseal } from "./seal.ts";
import type { Upload } from "./files.ts";
import type { Pair } from "./showing.ts";
import type { Found, GameAt } from "./world-files.ts";

export interface Ticket {
  /** Whose thread this is. A later ticket for it makes this one old. */
  thread: string;
  /** Null where there is none, and then `picture`, `clip` and `voiced` are too. */
  desk: string | null;
  pass: string | null;
  picture: (Pair & { asked?: "look" | "return" }) | null;
  react: boolean;
  clip: (Pair & { asked: boolean }) | null;
  voiced: Pair | null;
  /** Why the message's clip the player turned on can't come, in the world's words. */
  silent: string | null;
  /** The player's game, when there is a file to pass on or to open. */
  game: GameAt | null;
  /** The player's own files, to pass on after the reply. */
  sending: Upload[];
  /** The photo or recording they found. */
  found: Found | null;
}

/** The field a tool's answer carries it in. */
const FIELD = "media";

export const sealTicket = (ticket: Ticket, secret: string): string => seal(deflateRawSync(JSON.stringify(ticket)).toString("base64"), secret);

export function openTicket(sealed: string, secret: string): Ticket | null {
  const packed = unseal(sealed, secret);
  return packed === null ? null : (JSON.parse(inflateRawSync(Buffer.from(packed, "base64")).toString("utf8")) as Ticket);
}

export const withTicket = <T extends object>(told: T, sealed: string | null) => (sealed === null ? told : { ...told, [FIELD]: sealed });

/** The sealed ticket in a tool's output, or null when it has none. */
export function ticketIn(output: unknown): string | null {
  const found = typeof output === "object" && output !== null ? (output as Record<string, unknown>)[FIELD] : null;
  return typeof found === "string" ? found : null;
}

/** Every tool that plays uses this, so the model reads the answer without the parts meant for the channel. */
export const toModelOutput = ({ [FIELD]: _ticket, forward: _forward, fileNotice: _notice, ...told }: Record<string, unknown>) => ({ type: "json" as const, value: told as never });
