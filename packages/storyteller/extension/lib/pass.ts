import { ApiRefusal, MEDIA_REFUSAL_SENTENCES, WorldClient } from "@clockgrove/client";

import { scopeOf, type GameAt } from "./world-files.ts";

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
export async function askForPass(at: GameAt, signal: AbortSignal): Promise<Pass | null> {
  try {
    const scope = await scopeOf(at, signal);
    const base = new URL(".", at.mcp);
    const client = new WorldClient(base.origin, {
      fetch: (input, init) => {
        const endpoint = new URL(input instanceof Request ? input.url : input);
        endpoint.pathname = base.pathname + endpoint.pathname.slice(1);
        return fetch(endpoint, { ...init, redirect: "error" });
      },
    });
    const { media, mediaPass } = await client.readSettings(async () => at.token, {
      ...scope, presents: "both", forms: ["descriptions"],
    }, signal);
    const refused: Pass["refused"] = mediaPass ? {} : { ...NONE.refused };
    for (const kind of KINDS) {
      const given = media[kind];
      if (!given.allowed) refused[kind] = MEDIA_REFUSAL_SENTENCES[given.reason];
    }
    return { pass: mediaPass ?? null, refused };
  } catch (error) {
    return error instanceof ApiRefusal && error.status === 403 ? NONE : null;
  }
}
