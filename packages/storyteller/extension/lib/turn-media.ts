import timers from "node:timers/promises";
import { ApiRefusal, MEDIA_REFUSAL_SENTENCES, WorldClient, type TurnMediaForm, type TurnMediaRequest } from "@clockgrove/client";

import { scopeOf, type GameAt } from "./world-files.ts";

const KINDS = ["picture", "ambient_sound", "voice"] as const;
export type Kind = (typeof KINDS)[number];
export interface Availability {
  forms: readonly TurnMediaForm[];
  refused: Partial<Record<Kind, string>>;
  voiceNotice?: string | undefined;
}

const NO_MEDIA = "This world sends no pictures or sound here, so it comes in words.";
const inWords = (why: string): Availability => ({ forms: [], refused: Object.fromEntries(KINDS.map(kind => [kind, why])) });
export const NONE = inWords(NO_MEDIA);
export const UNASKED = inWords("The world couldn't be asked for pictures and sound just now, so it comes in words. They can ask again in a minute.");

async function visitor(at: GameAt, signal: AbortSignal) {
  const scope = await scopeOf(at, signal);
  const base = new URL(".", at.mcp);
  const client = new WorldClient(base.origin, {
    fetch: (input, init) => {
      const endpoint = new URL(input instanceof Request ? input.url : input);
      if (endpoint.origin !== base.origin) throw new Error("Unexpected world address");
      endpoint.pathname = base.pathname + endpoint.pathname.slice(1);
      return fetch(endpoint, { ...init, redirect: "error" });
    },
  });
  const credential = async () => at.token;
  return {
    read: (request: TurnMediaRequest) => client.readTurnMedia(credential, scope, request, signal),
    settings: () => client.readSettings(credential, { ...scope, presents: "both", forms: ["descriptions"] }, signal),
  };
}

/** A refusal lasts like a successful lookup. A busy world can be asked again sooner. */
export async function available(at: GameAt, signal: AbortSignal): Promise<Availability | null> {
  try {
    const guest = await visitor(at, signal);
    const { available: forms = [] } = await guest.read({ turnMedia: "available" });
    const refused = { ...NONE.refused };
    if (forms.includes("pictures") || forms.includes("painting")) delete refused.picture;
    if (forms.includes("sound")) delete refused.ambient_sound;
    if (forms.includes("radio")) delete refused.voice;
    let voiceNotice: string | undefined;
    // Settings can explain a missing kind, but never enable it.
    if (Object.keys(refused).length) {
      const settings = await guest.settings().catch(() => null);
      for (const kind of KINDS) {
        const given = settings?.media[kind];
        if (refused[kind] && given && !given.allowed) {
          refused[kind] = MEDIA_REFUSAL_SENTENCES[given.reason];
          if (kind === "voice") voiceNotice = refused[kind];
        }
      }
    }
    return { forms, refused, voiceNotice };
  } catch (error) {
    return error instanceof ApiRefusal && [403, 404].includes(error.status) ? NONE : null;
  }
}

interface MediaParts {
  image?: { mimeType: string; data: string };
  audio?: { mimeType: string; data: string };
  words: string;
}

const RADIO_WAIT = 180_000;
const POLL_INTERVAL = 1_500;
const clips = new Set<string>();
const queues = new Map<string, Promise<void>>();

// Space collections even when several turns are waiting on the same world.
async function nextRead(world: string, deadline: number) {
  const previous = queues.get(world) ?? Promise.resolve();
  const slot = previous.then(async () => {
    const remaining = deadline - Date.now();
    if (remaining > 0) await timers.setTimeout(Math.min(POLL_INTERVAL, remaining));
  });
  queues.set(world, slot);
  await slot;
  if (queues.get(world) === slot) queues.delete(world);
}

async function collect(guest: Awaited<ReturnType<typeof visitor>>, world: string, thread: string, clip: string, deadline: number, signal: AbortSignal) {
  const key = JSON.stringify([world, thread, clip]);
  if (clips.has(key)) return [];
  clips.add(key);
  let delivered = false;
  try {
    while (!signal.aborted && Date.now() < deadline) {
      await nextRead(world, deadline);
      if (signal.aborted || Date.now() >= deadline) break;
      try {
        const result = await guest.read({ turnMedia: "radio", clip });
        if (result.clip === clip) continue;
        if (signal.aborted || Date.now() >= deadline) break;
        delivered = result.content.some(part => part.type === "audio");
        return result.content;
      } catch (error) {
        if (!(error instanceof ApiRefusal) || (error.status !== 429 && error.status < 500)) throw error;
        await timers.setTimeout(Math.min(10_000, Math.max(0, deadline - Date.now())), undefined, { signal });
      }
    }
    return [];
  } finally {
    if (delivered) setTimeout(() => clips.delete(key), RADIO_WAIT).unref();
    else clips.delete(key);
  }
}

export async function readMedia(at: GameAt, form: TurnMediaForm, thread = ""): Promise<MediaParts> {
  const deadline = Date.now() + RADIO_WAIT;
  const signal = AbortSignal.timeout(form === "pictures" || form === "sound" ? 15_000 : RADIO_WAIT);
  const guest = await visitor(at, signal);
  const result = await guest.read({ turnMedia: form });
  const content = result.clip ? await collect(guest, at.mcp, thread, result.clip, deadline, signal) : result.content;
  return {
    image: content.find(part => part.type === "image"),
    audio: content.find(part => part.type === "audio"),
    words: content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n"),
  };
}
