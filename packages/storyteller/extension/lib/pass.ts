/**
 * The world's pass for its media desk, asked for with the player's own game token. The engine gives one with its
 * Settings, to a guest who has joined the world's shared space. No tool or SDK call does this.
 */

import { MEDIA_REFUSAL_SENTENCES } from "@clockgrove/client";

import { isJson, type Json } from "./world.ts";

export const KINDS = ["picture", "ambient_sound", "voice"] as const;
export type Kind = (typeof KINDS)[number];

export interface Pass {
  /** Null when this world gives none. */
  pass: string | null;
  /** The world's own sentence for each kind it won't give. */
  refused: Partial<Record<Kind, string>>;
}

export const NO_MEDIA = "This world sends no pictures or sound here, so it comes in words.";
const NONE: Pass = { pass: null, refused: Object.fromEntries(KINDS.map((kind) => [kind, NO_MEDIA])) };

/** The world's answer about media, or null when it couldn't be asked. */
export async function askForPass(mcp: string, token: string, signal: AbortSignal): Promise<Pass | null> {
  const ask = async (path: string, body?: Json) => {
    const response = await fetch(new URL(`v1/${path}`, mcp), {
      method: body ? "POST" : "GET", signal, redirect: "error",
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status >= 500) throw new Error("The world could not answer.");
    const answer: unknown = response.ok ? await response.json() : null;
    return isJson(answer) ? answer : null;
  };
  try {
    const guest = await ask("private-games/guest");
    if (!isJson(guest?.scope)) return NONE;
    const { tenantId, worldId, timelineId, spaceId } = guest.scope;
    const scope = { tenantId, worldId, timelineId, spaceId };
    if (!(await ask("runtime/guests/join", scope))) return NONE;
    const settings = await ask("runtime/settings", { version: 1, ...scope, presents: "both", forms: ["descriptions"] });
    if (!isJson(settings?.media)) return NONE;
    const refused: Pass["refused"] = {};
    for (const kind of KINDS) {
      const given = settings.media[kind];
      if (isJson(given) && given.allowed === true) continue;
      const reason = isJson(given) ? String(given.reason) : "";
      refused[kind] = Object.hasOwn(MEDIA_REFUSAL_SENTENCES, reason) ? MEDIA_REFUSAL_SENTENCES[reason as keyof typeof MEDIA_REFUSAL_SENTENCES] : NO_MEDIA;
    }
    return typeof settings.mediaPass === "string" ? { pass: settings.mediaPass, refused } : { pass: null, refused: { ...NONE.refused, ...refused } };
  } catch {
    // The error is dropped: it can quote the request.
    return null;
  }
}
