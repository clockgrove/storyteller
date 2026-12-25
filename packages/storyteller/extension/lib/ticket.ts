/**
 * What a turn's pictures and sound are to be, handed from the storyteller's tools to the channel. It holds the
 * world's own answers and its media pass, so it is sealed, and the model never sees it.
 */

import { deflateRawSync, inflateRawSync } from "node:zlib";

import { seal, unseal } from "./seal.ts";
import type { Pair } from "./showing.ts";

export interface Ticket {
  /** Whose thread this is. A later ticket for it makes this one old. */
  thread: string;
  sequence: number;
  desk: string;
  pass: string | null;
  picture: (Pair & { asked?: "look" | "return" }) | null;
  react: boolean;
  clip: (Pair & { asked: boolean }) | null;
  voiced: Pair | null;
  /** Why the message's clip the player turned on can't come, in the world's words. */
  silent: string | null;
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
export const toModelOutput = ({ [FIELD]: _ticket, forward: _forward, ...told }: Record<string, unknown>) => ({ type: "json" as const, value: told as never });
