/** Sends a turn's words with their pictures and sound. The channel does the sending, and this asks the desk. */

import { decodePrivateGameAnswer, MediaDeskPictures, MediaDeskRadio, MediaDeskSounds } from "@clockgrove/client";

import { passOn, type FileHands } from "./deliver-files.ts";
import { FILES_ATTRIBUTE, kindOf, noticeIn, sealFiles, takesFiles, type FileKind, type Upload } from "./files.ts";
import { pngOf } from "./png.ts";
import { isJson } from "./world.ts";
import type { Pair } from "./showing.ts";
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
  newest.set(ticket.thread, ticket);
  const reaction = ticket.react && hands.react ? quietly("react", () => hands.react!()) : null;
  // The world opens a found file only until the player's next action, so it is asked for before anything else.
  const found = ticket.found && (await quietly("open what the player found", () => foundIn(ticket)));
  const drawn = found?.picture ?? (ticket.picture && !ticket.picture.asked ? await quietly("draw a picture", () => pictureFor(ticket)) : null);
  // The words go out alone when the app won't take the picture.
  if (!drawn || (await quietly("send a picture", async () => ((await hands.post(text, drawn)), true))) === null) await hands.post(text);
  await reaction;

  const work: Promise<unknown>[] = [];
  if (ticket.picture?.asked) {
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
  if (voice && ticket.clip) work.push(quietly("send a clip", () => clip(ticket, ticket.clip!, hands, voice)));
  if (voice && ticket.voiced) work.push(quietly("send a turn's clip", () => voiced(ticket, ticket.voiced!, hands, voice)));
  if (ticket.silent) work.push(quietly("say why no clip came", () => silence(ticket, ticket.silent!, hands)));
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

/** Check the projected answer against the desk contract. Only the radio needs spoken lines. */
const asPicture = ({ radio, ...answer }: Record<string, unknown>) => decodePrivateGameAnswer(answer);
const asAnswers = ({ answer, before }: Pair) => [asPicture(answer), before ? asPicture(before) : undefined] as const;
const deskFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: "error" });

/** The world's leave was checked when the ticket was made, and the desk checks the pass again. */
function settings({ pass }: Ticket) {
  const allowed = { allowed: true } as const;
  return { media: { picture: allowed, ambient_sound: allowed, voice: allowed }, mediaPass: pass, forms: ["descriptions"] } as never;
}

async function pictureFor(ticket: Ticket): Promise<Picture | null> {
  const { picture } = ticket;
  if (!picture) return null;
  let superseded = false;
  const desk = new MediaDeskPictures({
    deskUrl: ticket.desk!,
    // The client would draw a picture in a refused painting's place, even when a later turn is why.
    fetch: async (input, init) => {
      if (superseded) return new Response(null, { status: 409 });
      const response = await deskFetch(input, init);
      superseded = response.status === 409;
      return response;
    },
  });
  desk.useSettings(settings(ticket));
  const [answer, before] = asAnswers(picture);
  const shown = await (picture.asked ? desk.turn(answer, before, picture.asked).picture : desk.picture(answer, before));
  if (!shown) return null;
  if ("svg" in shown) return { bytes: await pngOf(shown.svg), type: "image/png", alt: shown.alt, name: "place.png" };
  return { bytes: Buffer.from(shown.image, "base64"), type: shown.type, alt: shown.alt, name: nameOf("painting", shown.type) };
}

async function clip(ticket: Ticket, pair: Pair & { asked: boolean }, hands: Hands, voice: NonNullable<Hands["voice"]>): Promise<void> {
  const desk = new MediaDeskSounds({ deskUrl: ticket.desk!, fetch: deskFetch });
  desk.useSettings(settings(ticket));
  const heard = await desk.clip(...asAnswers(pair));
  if (heard) await voice({ bytes: Buffer.from(heard.audio, "base64"), type: heard.type, name: nameOf("place", heard.type), transcript: heard.transcript.map(({ words }) => words).join("\n") });
  else if (pair.asked) await hands.post(NO_SOUND);
}

async function silence({ thread }: Ticket, why: string, hands: Hands): Promise<void> {
  if (told.has(thread)) return;
  told.add(thread);
  await hands.post(why);
}

async function voiced(ticket: Ticket, pair: Pair, hands: Hands, voice: NonNullable<Hands["voice"]>): Promise<void> {
  const desk = new MediaDeskRadio({ deskUrl: ticket.desk!, fetch: deskFetch });
  desk.useSettings(settings(ticket));
  const turn = ({ look, inventory, heard, radio }: Pair["answer"]) => ({
    look: { ...(isJson(look) ? look : {}), heard, inventory: Array.isArray(inventory) ? inventory.map(item => item.name) : [] },
    ...(isJson(radio) ? radio : {}),
  } as unknown as Parameters<MediaDeskRadio["worldTurn"]>[0]);
  desk.sound(true);
  const play = await desk.worldTurn(turn(pair.answer), pair.before ? turn(pair.before) : undefined).play;
  if (!play) return;
  if ("told" in play) return silence(ticket, play.told, hands);
  told.delete(ticket.thread);
  const transcript = [play.label, ...play.transcript.map((line) => ("words" in line ? `${line.speaker}: ${line.words}` : line.name))].join("\n");
  await voice({ bytes: Buffer.from(play.audio, "base64"), type: play.type, name: nameOf("turn", play.type), transcript });
}
