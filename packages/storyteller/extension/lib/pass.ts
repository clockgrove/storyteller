/**
 * The world's pass for its media desk, asked for with the player's own game token. The engine gives one with its
 * Settings, to a guest who has joined the world's shared space. The client reads the Settings, but has no call that
 * finds a guest's place or joins it.
 */

import { ApiRefusal, decodeBrowserScope, MEDIA_REFUSAL_SENTENCES, WorldClient } from "@clockgrove/client";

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
const inWords = (why: string): Pass => ({ pass: null, refused: Object.fromEntries(KINDS.map((kind) => [kind, why])) });
export const NONE = inWords(NO_MEDIA);
/** For a world that couldn't be asked, which may still have media. */
export const UNASKED = inWords("The world couldn't be asked for pictures and sound just now, so it comes in words. They can ask again in a minute.");

/** The world's answer about media, or null when it couldn't be asked. Only a 403 is its no: a full or busy world may say yes later. */
export async function askForPass(mcp: string, token: string, signal: AbortSignal): Promise<Pass | null> {
  const at = (path: string) => new URL(`v1/${path}`, mcp);
  const ask = async (path: string, body?: Json): Promise<unknown> => {
    const response = await fetch(at(path), {
      method: body ? "POST" : "GET", signal, redirect: "error",
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new ApiRefusal(response.status);
    return response.json();
  };
  try {
    const guest = await ask("private-games/guest");
    const { tenantId, worldId, timelineId, spaceId } = isJson(guest) && isJson(guest.scope) ? guest.scope : {};
    const scope = decodeBrowserScope({ tenantId, worldId, timelineId, spaceId });
    await ask("runtime/guests/join", { ...scope });
    // The client asks at the root of the address, but a world may be served below it. The token follows no redirect.
    const world = new WorldClient(new URL(mcp).origin, { fetch: (_, init) => fetch(at("runtime/settings"), { ...init, redirect: "error" }) });
    const { media, mediaPass } = await world.readSettings(async () => token, { ...scope, presents: "both", forms: ["descriptions"] }, signal);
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
