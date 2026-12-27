/**
 * The photos and voice memos a player sends with a message. The channel takes them off before the model gets it, and
 * hands them on as sealed references. Here each one waits for the player's yes, and then goes on the turn's ticket.
 */

import type { Slot } from "./game.ts";
import type { Sender } from "./player.ts";
import { seal, unseal } from "./seal.ts";
import { same } from "./view.ts";
import { agree, erase, standing, type FileKind, type GameAt, type Notice } from "./world-files.ts";
import { isJson, listTools, type Json } from "./world.ts";

export type { FileKind };

/** One file at the messaging service. */
export interface Upload {
  /** The service's own id for it. Never shown to the model. */
  ref: string;
  kind: FileKind;
  /** In bytes, when the service says. */
  size?: number;
}

/** A file that passed its check and is not in the world yet. */
export interface Ready {
  item: string;
  /** What the player and the model call it, such as "your photo". */
  called: string;
}

/** One player's files in one game. It never holds a file. */
export interface Files {
  /** The references dealt with, so that several tool calls in one turn deal with a file once. */
  taken: string[];
  /** Waiting for the player's yes. */
  waiting: Upload[];
  /** The notice they were shown, and the turn it went out in. */
  shown: { notice: string; turn: number } | null;
  /** What the channel is to pass on after this turn's reply. */
  sending: { turn: number; uploads: Upload[] };
  /** Something was passed on, so the world is asked about it once a turn. */
  sent: boolean;
  asked: number;
  /** The uploads as the model was last told of them. */
  told: string;
  ready: Ready[];
  /** The items that came into the world or were deleted, so they are not offered again. */
  brought: string[];
  /** What was shown or played in a turn, with the event that opens it, sealed. */
  found: { turn: number; sealed: string } | null;
}

export const newFiles = (): Files => ({
  taken: [], waiting: [], shown: null, sending: { turn: -1, uploads: [] }, sent: false, asked: -1, told: "", ready: [], brought: [], found: null,
});

/** The most files that wait for one yes, and the references remembered. */
const MOST = 10;
const REMEMBERED = 40;

/** The key of the sealed references among the sender's auth attributes. eve gives those to tools and never to the model. */
export const FILES_ATTRIBUTE = "storyteller_files";

/** For the attributes of a message's `auth`, under `FILES_ATTRIBUTE`. */
export const sealFiles = (uploads: readonly Upload[], secret: string): string => seal(JSON.stringify(uploads), secret);

/** The files that came with the message being answered. */
export function filesOf(sender: Sender | null, secret: string): Upload[] {
  const sealed = sender?.attributes?.[FILES_ATTRIBUTE];
  const text = typeof sealed === "string" ? unseal(sealed, secret) : null;
  return text === null ? [] : (JSON.parse(text) as Upload[]);
}

/** Whether the desk checks this type of file, and as what. */
export const kindOf = (type: string): FileKind | null => (/^image\//i.test(type) ? "photo" : /^audio\//i.test(type) ? "sound" : null);

/**
 * Whether the world has the tools for players' files, or undefined when it can't be asked. One that has them may still
 * take none, which its games say.
 */
export const takesFiles = async (url: string): Promise<boolean | undefined> => (await listTools(url))?.includes("play_media");

export const nameOf = (kind: FileKind) => (kind === "photo" ? "photo" : "recording");

/** "photo", "photo and recording" or "photos". */
function namesOf(uploads: readonly Upload[]): string {
  const count = (kind: FileKind) => uploads.filter((upload) => upload.kind === kind).length;
  return (["photo", "sound"] as const).flatMap((kind) => (count(kind) === 0 ? [] : [`${nameOf(kind)}${count(kind) > 1 ? "s" : ""}`])).join(" and ");
}

const TURNED_AWAY = (what: string) => `This world takes no photos or recordings, so nobody looked at their ${what} and it went nowhere. Tell them so politely, and that they can say in words what they'd like to do.`;
const UNASKED = (what: string) => `Their ${what} went nowhere, since the world couldn't be asked about it just now. Tell them, and that they can send it again soon.`;
const OVER = (what: string) => `Their game is over, so their ${what} went nowhere. Tell them, and that they can send it again once they have started a new one.`;
const CHECKING = (what: string) => `Their ${what} is being passed on and checked now. Tell them so, and that they'll hear in a message of its own whether it passed. It is not in the world yet, so don't tell of it there.`;
const ASKED = (what: string) => `Their ${what} has gone nowhere yet. A message of its own, just above your reply, tells them who will see it and how it is checked. Don't repeat or sum it up. Ask them to read it and say yes or no.`;

/** The world's notice word for word, for the channel to post. */
function wording({ seenBy, checkedBy, deleting }: Notice, uploads: readonly Upload[]): string {
  const what = namesOf(uploads);
  return [
    `Before I pass on your ${what}, here is who will see it.`,
    seenBy,
    `It is checked first:\n${checkedBy.map(({ service, does }) => `- ${service} ${does}.`).join("\n")}`,
    deleting,
    "I never look at it myself. Once the media desk has it, I delete the copy at the messaging service.",
    `Say yes to send your ${what}, or no to leave it out.`,
  ].join("\n\n");
}

const change = (slot: Slot, more: (files: Files) => Partial<Files>) =>
  slot.update((thread) => ({ ...thread, files: thread.files && { ...thread.files, ...more(thread.files) } }));

const toSend = ({ sending }: Files, turn: number, uploads: Upload[]) =>
  ({ sent: true, sending: { turn, uploads: [...(sending.turn === turn ? sending.uploads : []), ...uploads] } });

/** `files` is for the model, and `fileNotice` for the channel to post as a message of its own. */
const show = (slot: Slot, turn: number, notice: Notice, waiting: Upload[]): Json => {
  change(slot, () => ({ waiting, shown: { notice: notice.version, turn } }));
  return { files: ASKED(namesOf(waiting)), fileNotice: wording(notice, waiting) };
};

/** Deals with the files of the message being answered, once, whichever tool the turn began with. */
export async function takeIn(at: GameAt | null, slot: Slot, turn: number, uploads: readonly Upload[], signal?: AbortSignal): Promise<Json> {
  const files = slot.get().files!;
  const fresh = uploads.filter(({ ref }) => !files.taken.includes(ref)).slice(0, MOST);
  if (fresh.length === 0) return {};
  const what = namesOf(fresh);
  if (!at) return { files: `They sent a ${what}, and have no game yet. Start one now, and it is dealt with then.` };
  change(slot, ({ taken }) => ({ taken: [...taken, ...fresh.map(({ ref }) => ref)].slice(-REMEMBERED) }));
  const world = await standing(at, signal);
  if (!world) return { files: (world === null ? TURNED_AWAY : slot.get().over ? OVER : UNASKED)(what) };
  if (!world.agreed) return show(slot, turn, world.notice, [...files.waiting, ...fresh].slice(-MOST));
  change(slot, (now) => toSend(now, turn, fresh));
  return { files: CHECKING(what) };
}

/**
 * The player's answer to the notice. Like starting over, a yes counts only in their own next message after they were
 * shown it, and not when someone else's message joined that turn.
 */
export async function answered(at: GameAt, slot: Slot, turn: number, steered: boolean, yes: boolean, signal?: AbortSignal): Promise<Json> {
  const { waiting, shown } = slot.get().files!;
  const what = namesOf(waiting);
  if (!yes) {
    if (waiting.length > 0) {
      change(slot, () => ({ waiting: [], shown: null }));
      return { files: `Their ${what} was left out and went nowhere. Say so in a few words.` };
    }
    return { files: (await agree(at, false, signal)) === "done"
      ? "Their yes is taken back. They can send nothing more until they say yes again, and nobody else can open what they brought. It is still in the world until they ask to delete it."
      : "The world couldn't be told just now, so their yes still stands. Tell them to ask again soon." };
  }
  if (waiting.length === 0) return { files: "No photo or recording of theirs waits for a yes. Tell them they can send one." };
  if (shown?.turn === turn) return { files: ASKED(what) };
  const current = shown?.turn === turn - 1 && !steered;
  const said = current ? await agree(at, shown.notice, signal) : "changed";
  if (said === "done") {
    change(slot, (now) => ({ ...toSend(now, turn, waiting), waiting: [], shown: null }));
    return { files: CHECKING(what) };
  }
  const world = said === "changed" ? await standing(at, signal) : undefined;
  return world ? show(slot, turn, world.notice, waiting) : { files: UNASKED(what) };
}

/** Deletes what the player brought: one thing by its name, or "all". */
export async function remove(at: GameAt, slot: Slot, name: string, signal?: AbortSignal): Promise<Json> {
  const { files, scene } = slot.get();
  const { ready, brought } = files!;
  const gone = (items: string[]) => {
    slot.update((thread) => ({ ...thread, scene: null }));
    change(slot, (now) => ({ ready: now.ready.filter(({ item }) => !items.includes(item)), brought: [...new Set([...now.brought, ...items])] }));
  };
  if (/^(all|everything)$/i.test(name.trim())) {
    const world = await standing(at, signal);
    if (!world) return { files: "What they brought couldn't be deleted just now. Tell them to ask again soon." };
    const items = [...new Set([...world.uploads.flatMap(({ item }) => item ?? []), ...brought])];
    const left: string[] = [];
    for (const item of items) if ((await erase(at, { item }, signal)) === "failed") left.push(item);
    gone(items.filter((item) => !left.includes(item)));
    return { files: left.length > 0 ? `${items.length - left.length} of the ${items.length} they brought were deleted, and the rest couldn't be. Tell them to ask again soon.` : "Everything they brought is deleted for good." };
  }
  const waiting = ready.find(({ called }) => same(called, name));
  const thing = scene?.things.find((other) => same(other.name, name));
  if (!waiting && !thing) return { files: "Nothing here goes by that name. Look, and use the thing's name, or `all`." };
  const erased = await erase(at, waiting ? { item: waiting.item } : { thing: thing!.id }, signal);
  if (erased === "failed") return { files: "It couldn't be deleted just now. Tell them to ask again soon." };
  if (erased === "none") {
    return { files: "It couldn't be deleted. It may not be theirs. Only whoever brought a thing can have it deleted." };
  }
  gone(waiting ? [waiting.item] : []);
  return { files: "It is deleted for good, and gone from the world." };
}

/** Once a turn, how the files they sent stand. One that passed becomes something the player can do. */
export async function refresh(at: GameAt, slot: Slot, turn: number, signal?: AbortSignal): Promise<Json> {
  const files = slot.get().files!;
  if (!files.sent || files.asked === turn) return {};
  change(slot, () => ({ asked: turn }));
  const world = await standing(at, signal);
  if (!world) return {};
  const passed = world.uploads.filter(({ state, item }) => state === "passed" && item && !files.brought.includes(item)).reverse();
  const ready = passed.map(({ item, kind }, n): Ready => {
    const before = passed.slice(0, n).filter((other) => other.kind === kind).length;
    return { item: item!, called: `your ${nameOf(kind)}${before > 0 ? ` ${before + 1}` : ""}` };
  });
  const told = JSON.stringify(world.uploads.map(({ uploadId, state }) => [uploadId, state]));
  // The next action looks again, so that `canDo` has what passed since.
  if (JSON.stringify(ready) !== JSON.stringify(files.ready)) slot.update((thread) => ({ ...thread, scene: null }));
  change(slot, () => ({ ready, told }));
  if (told === files.told) return {};
  const lines = [
    ...ready.map(({ called }) => `${called} passed its check, and they were told. It is not in the world until they leave it or take it out, which \`act\` does: "leave ${called} here" or "take out ${called}".`),
    ...world.uploads.filter(({ state }) => state === "checking").map(({ kind }) => `Their ${nameOf(kind)} is still being checked.`),
    ...world.uploads.filter(({ state, uploadId }) => (state === "refused" || state === "unchecked") && !files.told.includes(JSON.stringify([uploadId, state])))
      .map(({ kind, reason }) => `Their ${nameOf(kind)} was not kept, and they were told. ${reason ?? ""}`.trim()),
  ];
  return lines.length > 0 ? { theirFiles: lines } : {};
}

/** The notice in a tool's output, for the channel to post as a message of its own, or null when there is none. */
export const noticeIn = (output: unknown): string | null => (isJson(output) && typeof output.fileNotice === "string" ? output.fileNotice : null);
