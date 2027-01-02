import timers from "node:timers/promises";
import { ApiRefusal, MEDIA_REFUSAL_SENTENCES, mediaTextMetadata, WorldClient, type TurnMediaForm, type TurnMediaRequest } from "@clockgrove/client";

import { picturePlace } from "./showing.ts";
import { callGuest, isJson, type Json } from "./world.ts";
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

// The SDK rejects the entire response if optional facts fail decoding. Discard
// only that field before the SDK validates the rest, including the image.
function checkFacts(reply: unknown) {
  if (!isJson(reply) || !Array.isArray(reply.content)) return;
  for (const part of reply.content) {
    if (!isJson(part) || part.type !== "text" || !isJson(part._meta) || !("facts" in part._meta)) continue;
    const meta = part._meta;
    if (typeof meta.alt !== "string") {
      delete part._meta;
      continue;
    }
    try {
      const decoded = mediaTextMetadata(meta, "_meta");
      const light = "facts" in decoded && decoded.facts?.lightLeft;
      if (light && (light.left < 0 || light.capacity <= 0 || light.left > light.capacity || !light.name.trim())) delete meta.facts;
    } catch {
      delete meta.facts;
    }
  }
}

async function visitor(at: GameAt, signal: AbortSignal, painting = false) {
  const scope = await scopeOf(at, signal);
  const base = new URL(".", at.mcp);
  const client = new WorldClient(base.origin, {
    fetch: async (input, init) => {
      const endpoint = new URL(input instanceof Request ? input.url : input);
      if (endpoint.origin !== base.origin) throw new Error("Unexpected world address");
      endpoint.pathname = base.pathname + endpoint.pathname.slice(1);
      // Client 0.216 rejects clip on painting replies. Use its pictures decoder
      // (the same shape plus clip), preserving the requested form on the wire.
      if (painting && typeof init?.body === "string") {
        const body = JSON.parse(init.body);
        if (body.turnMedia === "pictures") init = { ...init, body: JSON.stringify({ ...body, turnMedia: "painting" }) };
      }
      const response = await fetch(endpoint, { ...init, redirect: "error" });
      // The SDK exposes the refusal status but drops Retry-After.
      if (response.status === 429 || response.status === 503) {
        slowDown(at.mcp, response.headers.get("retry-after"));
      }
      if (response.ok && endpoint.pathname.endsWith("/visitors/turn")) {
        const json = response.json.bind(response);
        response.json = async () => {
          const reply = await json();
          checkFacts(reply);
          return reply;
        };
      }
      return response;
    },
  });
  const credential = async () => at.token;
  return {
    read: (request: TurnMediaRequest, until = signal) => client.readTurnMedia(credential, scope, request, until),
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

export interface Radio {
  key: string;
  action: Json;
}

export function successful(value: Json) {
  return value.ok !== false && isJson(value.outcome) && ["committed", "waiting", "waited"].includes(String(value.outcome.status));
}

// Replay the exact keyed request. The world returns its receipt without acting again.
export async function actionRadio(at: GameAt, move: Radio, signal: AbortSignal): Promise<{ clip?: string | MediaParts; notice?: string }> {
  if (!move.key || !isJson(move.action)) return {};
  const { value } = await callGuest(at.mcp, "play_act", {
    token: at.token, key: move.key, action: move.action, turnMedia: "radio", presents: "sound",
  }, signal);
  if (!value || !successful(value)) return {};
  if (typeof value.clip === "string" && value.clip) return { clip: value.clip };
  if (isJson(value.radio) && isJson(value.radio.audio) && typeof value.radio.words === "string") {
    const { data, mimeType } = value.radio.audio;
    if (typeof data === "string" && typeof mimeType === "string") return { clip: { audio: { data, mimeType }, words: value.radio.words } };
  }
  const notice = Object.values(MEDIA_REFUSAL_SENTENCES).find(sentence => value.message === "Radio play unavailable. " + sentence);
  return { notice };
}

type Description = Extract<ReturnType<typeof mediaTextMetadata>, { alt: string }>;

export interface MediaParts {
  facts?: Description["facts"];
  pending?: () => Promise<MediaParts>;
  place?: string | undefined;
  image?: { mimeType: string; data: string };
  audio?: { mimeType: string; data: string };
  words: string;
}

export const RADIO_WAIT = 180_000;
export const PAINTING_READY = Symbol("painting ready");
const POLL_INTERVAL = 1_500;
const clips = new Set<string>();
const queues = new Map<string, Promise<void>>();

const retryAt = new Map<string, number>();

function slowDown(world: string, header: string | null) {
  const now = Date.now();
  const hint = header && /^\d+$/.test(header) ? now + Number(header) * 1_000 : Date.parse(header ?? "");
  const until = Math.min(now + RADIO_WAIT, Number.isNaN(hint) ? now + 10_000 : hint);
  if (until <= (retryAt.get(world) ?? now)) return;
  retryAt.set(world, until);
  setTimeout(() => {
    if (retryAt.get(world) === until) retryAt.delete(world);
  }, until - now).unref();
}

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

// A delivery can still be posting the words or waiting for a painting when the game ends.
const active = new Map<string, { controller: AbortController; deliveries: number }>();

export function trackDelivery(token: string) {
  const game = active.get(token) ?? { controller: new AbortController(), deliveries: 0 };
  active.set(token, game);
  game.deliveries++;
  return {
    signal: game.controller.signal,
    release() {
      if (--game.deliveries === 0 && active.get(token) === game) active.delete(token);
    },
  };
}

export function endCollection(token: string) {
  const game = active.get(token);
  active.delete(token);
  game?.controller.abort();
}

async function collect(guest: Awaited<ReturnType<typeof visitor>>, at: GameAt, thread: string, clip: string, deadline: number, form: TurnMediaForm, ended: AbortSignal) {
  const world = at.mcp;
  const key = JSON.stringify([world, thread, clip]);
  if (clips.has(key)) return [];
  clips.add(key);
  const timeout = AbortSignal.timeout(Math.max(0, deadline - Date.now()));
  const signal = AbortSignal.any([ended, timeout]);
  let collected = false;
  try {
    while (!signal.aborted && Date.now() < deadline) {
      await nextRead(world, deadline);
      if (signal.aborted || Date.now() >= deadline) break;
      if (Date.now() < (retryAt.get(world) ?? 0)) continue;
      try {
        const result = await guest.read({ turnMedia: "radio", clip }, signal);
        if (result.clip === clip) continue;
        if (result.clip) break;
        if (signal.aborted || Date.now() >= deadline) break;
        collected = result.content.some(part => part.type === (form === "pictures" || form === "painting" ? "image" : "audio"));
        return result.content;
      } catch (error) {
        if (signal.aborted || Date.now() >= deadline) break;
        if (!(error instanceof ApiRefusal) || (error.status !== 429 && error.status < 500)) throw error;
        if (!retryAt.has(world)) slowDown(world, null);
      }
    }
    return [];
  } finally {
    if (!collected && signal.reason !== PAINTING_READY) console.error("The storyteller could not collect pending turn media.");
    if (collected) setTimeout(() => clips.delete(key), RADIO_WAIT).unref();
    else clips.delete(key);
  }
}

export async function readMedia(at: GameAt, form: TurnMediaForm, thread: string, ended: AbortSignal, handle?: string, deadline = Date.now() + RADIO_WAIT): Promise<MediaParts> {
  const remaining = Math.max(0, deadline - Date.now());
  const signal = AbortSignal.timeout(form === "pictures" || form === "sound" ? Math.min(15_000, remaining) : remaining);
  const guest = await visitor(at, signal, form === "painting");
  const result = handle ? { clip: handle, content: [] } : await guest.read({ turnMedia: form === "painting" ? "pictures" : form });
  const place = "answer" in result ? picturePlace(result.answer) : undefined;
  const { clip } = result;
  if (!clip) return parts(result.content, place);
  // Keep the scope and place from this answer. Only the first read has a short timeout.
  const pending = async () => {
    try {
      return parts(await collect(guest, at, thread, clip, deadline, form, ended), place);
    } catch (error) {
      // Collection already logged a single, data-free failure. Preserve radio refusal notices.
      if (form === "radio") throw error;
      return { words: "" };
    }
  };
  return form === "pictures" || form === "painting" ? { place, words: "", pending } : pending();
}

type Guest = Awaited<ReturnType<typeof visitor>>;
function parts(content: Awaited<ReturnType<Guest["read"]>>["content"], place?: string): MediaParts {
  const image = content.find(part => part.type === "image");
  const index = image ? content.indexOf(image) : -1;
  const before = content[index - 1];
  const after = image && content[index + 1];
  // Older drawings pair a leading description with the image. A painting
  // can instead carry its description on the following text block.
  const description = before?.type === "text" ? before : undefined;
  const following = after?.type === "text" ? after : undefined;
  const metadata = following?._meta && "alt" in following._meta ? following._meta : description?._meta;
  const meta = metadata && "alt" in metadata ? metadata : undefined;
  return {
    image,
    facts: meta?.facts,
    place,
    audio: content.find(part => part.type === "audio"),
    words: image ? (description?.text || meta?.alt || following?.text || "") : content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n"),
  };
}
