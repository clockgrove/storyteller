/** Sends a turn's words with their pictures and sound. The channel does the sending, and this asks the world. */

import { setImmediate } from "node:timers/promises";
import { ApiRefusal, MEDIA_REFUSAL_SENTENCES } from "@clockgrove/client";

import { playerOf, seatOf, type Sender } from "./player.ts";
import { passOn, type FileHands } from "./deliver-files.ts";
import { FILES_ATTRIBUTE, kindOf, noticeIn, sealFiles, takesFiles, type FileKind, type Upload } from "./files.ts";
import { actionRadio, RADIO_WAIT, readMedia, trackDelivery, type MediaParts, type Radio } from "./turn-media.ts";
import { openTicket, ticketIn, type Ticket } from "./ticket.ts";
import { openFound } from "./world-files.ts";

export { guidance as helpGuidance, helpFor } from "./referral.ts";
export { FILES_ATTRIBUTE, kindOf, noticeIn, sealFiles, takesFiles, ticketIn };
export type { FileHands, FileKind, Upload };

export interface Picture {
  bytes: Uint8Array;
  /** `image/png`, or what a painting came as. */
  type: string;
  /** Every fact the picture shows, in words. Send it wherever the app takes alt text. */
  alt: string;
  name: string;
}

export interface Clip {
  bytes: Uint8Array;
  type: string;
  name: string;
  /** What is heard, in words. */
  transcript: string;
}

/** What a channel can do for the player it is answering. */
export interface Hands {
  /** Sends one message: words, a picture, or both together. */
  post(text: string, picture?: Picture): Promise<unknown>;
  /** Sends a voice message. Leave it out where the app has none. */
  voice?(clip: Clip): Promise<unknown>;
  /** Reacts to the player's message. Leave it out where the app has no reactions. */
  react?(): Promise<unknown>;
  /** Gets and deletes the files players send. Leave it out where the card has no `files`. */
  files?: FileHands;
}

export interface Reply {
  text: string;
  /** From `ticketIn`, of the last tool call before the reply. */
  ticket: string | null;
  /** The extension's own secret. */
  secret: string | undefined;
}

const AI_MADE = "Made by AI.";
const NO_SOUND = "No sound came from the world just now.";

const NAMES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "audio/mpeg": "mp3", "audio/mp4": "m4a" };
const nameOf = (what: string, type: string) => `${what}.${NAMES[type] ?? type.split("/")[1]}`;

type Channel = "text" | "browser";

/** The latest text delivery in each thread while its work is pending. */
const newest = new Map<string, Ticket>();
/** Threads told why their clips don't come, until one comes again. */
const told = new Set<string>();

/** Media never costs the player their words, so a failure is one line for the owner. */
const quietly = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
  try {
    return await run();
  } catch (error) {
    console.error(`The storyteller could not ${what} (${error instanceof Error ? error.name : "unknown"}).`);
    return null;
  }
};

/**
 * Sends the reply. What comes after the words, a painting, a clip or the check of a player's file, goes to `later`,
 * which must keep the process going for up to three minutes, such as `waitUntil` from `@vercel/functions`.
 */
export async function deliver({ text, ticket: sealed, secret }: Reply, hands: Hands, later: (work: Promise<unknown>) => void): Promise<void> {
  const ticket = sealed && secret ? await quietly("read its own ticket", async () => openTicket(sealed, secret)) : null;
  if (!ticket) return void (await hands.post(text));
  return send(ticket, text, hands, later, "text");
}

/** Check the sealed thread before asking the world for anything. The sender comes from the app's own authentication. */
export function deliveryFor(sealed: string, secret: string, sender: Sender, sessionId: string, live: boolean) {
  if (secret.length < 16 || !sessionId) return null;
  const seat = seatOf(playerOf(sender), secret);
  let ticket: Ticket | null;
  try {
    ticket = openTicket(sealed, secret);
  } catch {
    return null;
  }
  if (!ticket || ticket.thread !== `storyteller:game:${live ? "live-" : ""}${seat}:${sessionId}`) return null;
  return async (hands: Hands) => {
    const work: Promise<unknown>[] = [];
    await send(ticket, "", hands, job => work.push(job), "browser");
    await Promise.all(work);
  };
}

async function send(ticket: Ticket, text: string, hands: Hands, later: (work: Promise<unknown>) => void, channel: Channel) {
  if (channel === "text") newest.set(ticket.thread, ticket);
  const release = ticket.game && trackDelivery(ticket.game.token);
  const done = () => {
    release?.();
    if (newest.get(ticket.thread) === ticket) newest.delete(ticket.thread);
  };
  let work: Promise<unknown>[];
  try {
    work = await postReply(ticket, text, hands, channel);
  } catch (error) {
    done();
    throw error;
  }
  if (work.length) later(Promise.all(work).finally(done));
  else done();
}

async function postReply(ticket: Ticket, text: string, hands: Hands, channel: Channel) {
  const reaction = ticket.react && hands.react ? quietly("react", () => hands.react!()) : null;
  // The world opens a found file only until the player's next action, so it is asked for before anything else.
  const found = ticket.found && (await quietly("open what the player found", () => foundIn(ticket)));
  const drawing = !found?.picture && ticket.picture === "pictures"
    ? await quietly("draw a picture", () => requestDrawing(ticket)) : null;
  const drawn = found?.picture ?? (drawing && pictureFrom(drawing, "pictures"));
  // The words go out alone when the app won't take the picture.
  if (!drawn || (await quietly("send a picture", async () => ((await hands.post(text, drawn)), true))) === null) await hands.post(text);
  await reaction;

  const work: Promise<unknown>[] = [];
  if (ticket.picture === "painting" || drawing?.pending) {
    work.push(quietly("send a picture", async () => {
      const picture = drawing ? await finishDrawing(drawing) : await paintingFor(ticket, channel);
      // The browser attaches this stream to its original reply. A text would land at the end.
      if (!picture || (channel === "text" && newest.get(ticket.thread) !== ticket)) return;
      await hands.post(picture.alt.startsWith(AI_MADE) ? AI_MADE : "", picture);
    }));
  }
  const voice = hands.voice?.bind(hands);
  if (voice && found?.recording) work.push(quietly("send a recording", () => voice(found.recording)));
  if (ticket.game && ticket.sending.length > 0 && hands.files) {
    work.push(passOn(ticket.game, ticket.sending, hands.files, (words) => hands.post(words)));
  }
  const reason = ticket.silent;
  if (voice && reason) work.push(quietly("explain missing sound", async () => {
    await setImmediate();
    await explainSilence(ticket.thread, reason, hands);
  }));
  if (voice && ticket.game && (ticket.clip || ticket.voiced)) {
    work.push(queueSound(ticket.game.token, Boolean(ticket.radio), async deadline => {
      const play = async (form: "sound" | "radio", move?: Radio) => {
        if (Date.now() >= deadline) return;
        const ready = await quietly("collect a clip", () => readClip(ticket, form, hands, deadline, move));
        if (ready && Date.now() < deadline) await quietly("send a clip", () => voice(ready));
      };
      if (ticket.clip) await play("sound");
      if (!ticket.voiced) return;
      if (!ticket.radio) return play("radio");
      await setImmediate();
      for (const move of ticket.radio) await play("radio", move);
    }));
  }
  return work;
}

/** The file of the photo or recording they found, to go with its words. */
async function foundIn({ game, found }: Ticket): Promise<{ picture: Picture; recording?: never } | { recording: Clip; picture?: never } | null> {
  const file = game && found && (await openFound(game, found));
  if (!file) return null;
  const { bytes, type } = file;
  return found.medium === "photograph"
    ? { picture: { bytes, type, alt: found.words, name: nameOf("photo", type) } }
    : { recording: { bytes, type, name: nameOf("recording", type), transcript: found.words } };
}

async function requestDrawing(ticket: Ticket, deadline = Date.now() + RADIO_WAIT) {
  if (!ticket.game) return null;
  const result = await readMedia(ticket.game, "pictures", ticket.thread, undefined, deadline);
  return ticket.place && result.place && ticket.place !== result.place ? null : result;
}

async function finishDrawing(drawing: MediaParts | null) {
  if (!drawing) return null;
  return pictureFrom(drawing.pending ? await drawing.pending() : drawing, "pictures");
}

async function paintingFor(ticket: Ticket, channel: Channel): Promise<Picture | null> {
  const { game } = ticket;
  if (!game) return null;
  const deadline = Date.now() + RADIO_WAIT;
  // Capture the browser fallback before another move. Redeem its id only if needed.
  const fallback = channel === "browser" && ticket.canDraw
    ? quietly("draw a picture", () => requestDrawing(ticket, deadline)) : null;
  const result = await quietly("get a painting", () => readMedia(game, "painting", ticket.thread, undefined, deadline));
  const wrongPlace = ticket.place && result?.place && ticket.place !== result.place;
  if (result?.image && !wrongPlace) return pictureFrom(result, "painting");
  if (fallback) return finishDrawing(await fallback);
  if (!result || channel === "browser" || wrongPlace || newest.get(ticket.thread) !== ticket || Date.now() >= deadline) return null;
  return finishDrawing(await requestDrawing(ticket, deadline));
}

function pictureFrom(result: MediaParts, form: "painting" | "pictures"): Picture | null {
  const { image, words } = result;
  if (!image) return null;
  const name = nameOf(form === "painting" ? "painting" : "place", image.mimeType);
  return { bytes: Buffer.from(image.data, "base64"), type: image.mimeType, alt: words, name };
}

async function explainSilence(thread: string, sentence: string, hands: Hands): Promise<void> {
  if (told.has(thread)) return;
  told.add(thread);
  await hands.post(sentence);
}

// A new sound request supersedes the guest's pending job. Queue only the
// background work, including collection, so the next message can still play.
const sounds = new Map<string, Promise<void>>();

function queueSound(token: string, action: boolean, run: (deadline: number) => Promise<void>) {
  const previous = sounds.get(token);
  // Independent look requests still share the existing per-world polling pace.
  if (!previous && !action) return run(Date.now() + RADIO_WAIT);

  const expired = Promise.withResolvers<void>();
  let timedOut = false;
  const expire = () => {
    timedOut = true;
    expired.resolve();
  };
  let timer = previous ? setTimeout(expire, RADIO_WAIT).unref() : undefined;
  const start = async () => {
    if (timedOut) return;
    // Collection and channel uploads get a full window after queueing.
    clearTimeout(timer);
    timer = setTimeout(expire, RADIO_WAIT).unref();
    return Promise.race([run(Date.now() + RADIO_WAIT), expired.promise]);
  };
  // A queued ticket may expire before its predecessor finishes. Keep its
  // place in the chain so later messages cannot bypass the active upload.
  const tail = previous ? previous.then(start, start) : start();
  sounds.set(token, tail);
  const cleanup = () => {
    clearTimeout(timer);
    if (sounds.get(token) === tail) sounds.delete(token);
  };
  void tail.then(cleanup, cleanup);
  return Promise.race([tail, expired.promise]);
}

async function readClip(ticket: Ticket, form: "sound" | "radio", hands: Hands, deadline: number, move?: Radio): Promise<Clip | undefined> {
  if (!ticket.game) return;
  const action = move && await actionRadio(ticket.game, move, AbortSignal.timeout(Math.max(0, deadline - Date.now())));
  if (action && !action.clip) {
    if (action.notice) await explainSilence(ticket.thread, action.notice, hands);
    return;
  }
  const clip = action?.clip;
  const result = typeof clip === "object" ? clip : await readMedia(ticket.game, form, ticket.thread, clip, deadline).catch(async error => {
    if (form === "radio" && error instanceof ApiRefusal && error.reason && Object.hasOwn(MEDIA_REFUSAL_SENTENCES, error.reason)) {
      const sentence = MEDIA_REFUSAL_SENTENCES[error.reason as keyof typeof MEDIA_REFUSAL_SENTENCES];
      await explainSilence(ticket.thread, sentence, hands);
    }
    return null;
  });
  if (!result?.audio) {
    if (form === "sound" && ticket.clip?.asked) await hands.post(NO_SOUND);
    return;
  }
  if (form === "radio") told.delete(ticket.thread);
  const { audio, words } = result;
  return { bytes: Buffer.from(audio.data, "base64"), type: audio.mimeType, name: nameOf(form === "sound" ? "place" : "turn", audio.mimeType), transcript: words };
}
