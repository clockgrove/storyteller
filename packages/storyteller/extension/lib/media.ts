/** Sends a turn's words with their pictures and sound. The channel does the sending, and this asks the world. */

import { setImmediate } from "node:timers/promises";
import { ApiRefusal, MEDIA_REFUSAL_SENTENCES } from "@clockgrove/client";

import { playerOf, seatOf, type Sender } from "./player.ts";
import { passOn, type FileHands } from "./deliver-files.ts";
import { FILES_ATTRIBUTE, kindOf, noticeIn, sealFiles, takesFiles, type FileKind, type Upload } from "./files.ts";
import { readMedia, type Radio } from "./turn-media.ts";
import { openTicket, ticketIn, type Ticket } from "./ticket.ts";
import { openFound } from "./world-files.ts";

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

/** The newest turn in each thread with work still going, so a painting that comes after the next message is dropped. */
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
  return send(ticket, text, hands, later);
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
    await send(ticket, "", hands, job => work.push(job));
    await Promise.all(work);
  };
}

async function send(ticket: Ticket, text: string, hands: Hands, later: (work: Promise<unknown>) => void) {
  newest.set(ticket.thread, ticket);
  const reaction = ticket.react && hands.react ? quietly("react", () => hands.react!()) : null;
  // The world opens a found file only until the player's next action, so it is asked for before anything else.
  const found = ticket.found && (await quietly("open what the player found", () => foundIn(ticket)));
  const drawn = found?.picture ?? (ticket.picture === "pictures" ? await quietly("draw a picture", () => pictureFor(ticket)) : null);
  // The words go out alone when the app won't take the picture.
  if (!drawn || (await quietly("send a picture", async () => ((await hands.post(text, drawn)), true))) === null) await hands.post(text);
  await reaction;

  const work: Promise<unknown>[] = [];
  if (ticket.picture === "painting") {
    work.push(quietly("send a painting", async () => {
      const painting = await pictureFor(ticket);
      if (painting && newest.get(ticket.thread) === ticket) await hands.post(painting.alt.startsWith(AI_MADE) ? AI_MADE : "", painting);
    }));
  }
  const voice = hands.voice?.bind(hands);
  if (voice && found?.recording) work.push(quietly("send a recording", () => voice(found.recording)));
  if (ticket.game && ticket.sending.length > 0 && hands.files) {
    work.push(passOn(ticket.game, ticket.sending, hands.files, (words) => hands.post(words)));
  }
  if (voice && ticket.clip) work.push(quietly("send a clip", async () => {
    const ready = await readClip(ticket, "sound", hands);
    if (ready) await voice(ready);
  }));
  const reason = ticket.silent;
  if (voice && reason) work.push(quietly("explain missing sound", async () => {
    await setImmediate();
    await explainSilence(ticket.thread, reason, hands);
  }));
  if (voice && ticket.voiced) {
    work.push((async () => {
      // Collect together under the world's shared polling limit. Send in action order even if a later clip is ready first.
      if (ticket.radio) await setImmediate();
      const turns = [...new Set(ticket.radio ?? [undefined])].map(move =>
        quietly("collect a turn's clip", () => readClip(ticket, "radio", hands, move)));
      for (const turn of turns) {
        const ready = await turn;
        if (ready) await quietly("send a turn's clip", () => voice(ready));
      }
    })());
  }
  if (work.length === 0) {
    if (newest.get(ticket.thread) === ticket) newest.delete(ticket.thread);
    return;
  }
  later(Promise.all(work).then(() => {
    if (newest.get(ticket.thread) === ticket) newest.delete(ticket.thread);
  }));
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

async function pictureFor({ game, picture }: Ticket): Promise<Picture | null> {
  if (!game || !picture) return null;
  const painting = picture === "painting" ? await readMedia(game, picture) : null;
  // The world gives no painting when one fails its check. Its drawing of the place always tells the truth.
  const { image, words } = painting?.image ? painting : await readMedia(game, "pictures");
  if (!image) return null;
  const name = nameOf(painting?.image ? "painting" : "place", image.mimeType);
  return { bytes: Buffer.from(image.data, "base64"), type: image.mimeType, alt: words, name };
}

async function explainSilence(thread: string, sentence: string, hands: Hands): Promise<void> {
  if (told.has(thread)) return;
  told.add(thread);
  await hands.post(sentence);
}

async function readClip(ticket: Ticket, form: "sound" | "radio", hands: Hands, move?: Radio): Promise<Clip | undefined> {
  if (!ticket.game) return;
  const result = typeof move === "object" ? move : await readMedia(ticket.game, form, ticket.thread, move).catch(async error => {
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
