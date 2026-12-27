import { MEDIA_REFUSAL_SENTENCES } from "@clockgrove/client";

import { ask, type GameAt } from "./world-files.ts";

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
    const response = await ask(at, "settings", { version: 1, presents: "both", forms: ["descriptions"] }, signal);
    if (response.status === 403) return NONE;
    if (!response.ok) return null;
    const { media, mediaPass } = await response.json();
    const pass = typeof mediaPass === "string" ? mediaPass : null;
    const refused: Pass["refused"] = pass ? {} : { ...NONE.refused };
    for (const kind of KINDS) {
      const given = media[kind];
      if (given.allowed !== true) refused[kind] = MEDIA_REFUSAL_SENTENCES[given.reason as keyof typeof MEDIA_REFUSAL_SENTENCES] ?? NO_MEDIA;
    }
    return { pass, refused };
  } catch {
    return null;
  }
}
