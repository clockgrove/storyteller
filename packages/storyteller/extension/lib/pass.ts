/** Private games use their own media settings. Live play is words-only. */

import { ApiRefusal, MEDIA_REFUSAL_SENTENCES, PrivateGameClient } from "@clockgrove/client";

export const KINDS = ["picture", "ambient_sound", "voice"] as const;
export type Kind = (typeof KINDS)[number];

export interface Pass {
  /** Null when this world gives none. */
  pass: string | null;
  /** The world's own sentence for each kind it won't give. */
  refused: Partial<Record<Kind, string>>;
}

export const NO_MEDIA = "This world sends no pictures or sound here, so it comes in words.";
const inWords = (why: string): Pass => ({ pass: null, refused: Object.fromEntries(KINDS.map((kind) => [kind, why])) });
export const NONE = inWords(NO_MEDIA);
/** For a world that couldn't be asked, which may still have media. */
export const UNASKED = inWords("The world couldn't be asked for pictures and sound just now, so it comes in words. They can ask again in a minute.");

/** The world's answer about media, or null when it couldn't be asked. Only a 403 is its no: a full or busy world may say yes later. */
export async function askForPass(mcp: string, gameId: string, token: string, signal: AbortSignal): Promise<Pass | null> {
  // The client uses root paths, but a world may be served below the root. Never redirect the player's token.
  const send: typeof fetch = (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    return fetch(new URL(path.slice(1), mcp), { ...init, signal, redirect: "error" });
  };
  const presentation = { presents: "both", forms: ["descriptions"] } as const;
  try {
    const client = new PrivateGameClient(new URL(mcp).origin, send);
    const { media, mediaPass } = await client.readSettings(gameId, token, presentation);
    const refused: Pass["refused"] = mediaPass ? {} : { ...NONE.refused };
    for (const kind of KINDS) {
      const given = media[kind];
      if (!given.allowed) refused[kind] = MEDIA_REFUSAL_SENTENCES[given.reason];
    }
    return { pass: mediaPass ?? null, refused };
  } catch (error) {
    if (error instanceof ApiRefusal && error.status === 403) return NONE;
    // Only its status or name: the error itself can quote the request.
    console.error(`The storyteller could not ask the world for its media pass (${error instanceof ApiRefusal ? error.status : error instanceof Error ? error.name : "unknown"}).`);
    return null;
  }
}
