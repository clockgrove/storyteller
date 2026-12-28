/** Passes a player's files on to the world after the reply, and says how each check went. The model has no part in it. */

import { nameOf, type Upload } from "./files.ts";
import { collect, send, standing, type Checked, type FileKind, type GameAt } from "./world-files.ts";

/** What a channel can do with a file at its messaging service. */
export interface FileHands {
  /** Downloads it. */
  open(ref: string): Promise<Uint8Array>;
  /** Deletes the service's copy for good. */
  forget(ref: string): Promise<unknown>;
}

/** The world's own limits. */
const MOST_BYTES: Record<FileKind, number> = { photo: 25 * 1024 * 1024, sound: 10 * 1024 * 1024 };
/** The channel keeps the process going for three minutes. */
const WHOLE_MS = 170_000;
/** The world gives a check a minute and a half. */
const SEND_MS = 100_000;
const AGAIN_MS = 5_000;

const LATER = "It couldn't be checked just now, so it went nowhere. Carry on playing, and send it again later.";
/** The world never had the file, so the only copy stays where it is. */
const NEVER_THERE = new Set(["unreachable", "busy", "photos-off"]);

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const failure = (error: unknown) => (error instanceof Error ? error.name : "unknown");

export async function passOn(at: GameAt, uploads: readonly Upload[], files: FileHands, say: (text: string) => Promise<unknown>, againMs = AGAIN_MS): Promise<void> {
  const end = Date.now() + WHOLE_MS;
  // One at a time, so that a lost answer can be told from the world's list of what the player sent.
  for (const upload of uploads) {
    const about = (text: string) => say(`About your ${nameOf(upload.kind)}: ${text}`);
    try {
      await about(await passOne(at, upload, files, end, againMs));
    } catch (error) {
      console.error(`The storyteller could not say how a file's check went (${failure(error)}).`);
    }
  }
}

async function passOne(at: GameAt, { ref, kind, size }: Upload, files: FileHands, end: number, againMs: number): Promise<string> {
  const tooLarge = `it is too large to send. The most is ${MOST_BYTES[kind] / 1024 / 1024} MB. Nothing was kept.`;
  if ((size ?? 0) > MOST_BYTES[kind]) return tooLarge;
  let bytes: Uint8Array;
  try {
    bytes = await files.open(ref);
  } catch (error) {
    console.error(`The storyteller could not get a file from the messaging service (${failure(error)}).`);
    return "I couldn't get it from the messaging service, so it went nowhere. Please send it again.";
  }
  if (bytes.byteLength > MOST_BYTES[kind]) return tooLarge;
  const left = end - Date.now();
  if (left < againMs) return LATER;
  const before = (await standing(at))?.uploads.map(({ uploadId }) => uploadId);
  const answer = await send(at, kind, bytes, Math.min(SEND_MS, left));
  // An answer that was lost: the world's own list says whether the file got there. It is never sent twice.
  let checked = answer ? answer.checked : before && (await standing(at))?.uploads.find((other) => other.kind === kind && !before.includes(other.uploadId));
  if (!checked) return answer?.reason ?? LATER;
  let forgotten = false;
  const forget = async ({ outcome }: Checked) => {
    if (forgotten || (outcome !== undefined && NEVER_THERE.has(outcome))) return;
    forgotten = true;
    await files.forget(ref).catch((error) => console.error(`The storyteller could not delete a file at the messaging service (${failure(error)}).`));
  };
  await forget(checked);
  while (checked.state === "checking" && Date.now() + againMs < end) {
    await wait(againMs);
    checked = (await collect(at, checked.uploadId)) ?? checked;
  }
  if (checked.state === "passed") return "it passed the check. Tell me when you're where you want to leave it.";
  if (checked.state === "checking") return "it is still being checked. Ask me about it in a little while.";
  return checked.reason ?? answer?.reason ?? LATER;
}
