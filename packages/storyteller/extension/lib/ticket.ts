/**
 * What a turn's pictures, sound and files are to be, handed from the storyteller's tools to the channel. It holds the
 * game's token, so it is sealed, and the model never sees it.
 */

import { deflateRawSync, inflateRawSync } from "node:zlib";

import { seal, unseal } from "./seal.ts";
import type { Radio } from "./turn-media.ts";
import type { Upload } from "./files.ts";
import type { Found, GameAt } from "./world-files.ts";

export interface Ticket {
  /** Whose thread this is. A later ticket for it makes this one old. */
  thread: string;
  place?: string | undefined;
  picture: "pictures" | "painting" | null;
  /** The world also offers drawings for this painting. */
  canDraw?: boolean;
  react: boolean;
  clip: { asked: boolean } | null;
  voiced: boolean;
  radio?: Radio[] | undefined;
  silent?: string | undefined;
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
export const toModelOutput = ({ [FIELD]: _ticket, helpTicket: _help, forward: _forward, fileNotice: _notice, ...told }: Record<string, unknown>) => ({ type: "json" as const, value: told as never });
