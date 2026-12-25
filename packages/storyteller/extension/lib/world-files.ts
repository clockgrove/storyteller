/**
 * The world's routes for a photo or recording in a private game, called with the player's own game token. The world
 * makes the media desk's ticket and streams the file to the desk. `@clockgrove/client` has no calls for these.
 */

import { isJson, type Json, type WorldReply } from "./world.ts";

export type FileKind = "photo" | "sound";

/** One player's game, as its routes name it. */
export interface GameAt {
  /** The world's MCP address. Its other routes are beside it. */
  mcp: string;
  gameId: string;
  token: string;
}

/** What the world says will become of a file. A changed notice has another version. */
export interface Notice {
  version: string;
  seenBy: string;
  checkedBy: { service: string; does: string }[];
  deleting: string;
}

/** Where a file the player sent stands. `reason` is the world's own sentence when it wasn't kept. */
export interface Checked {
  uploadId: string;
  kind: FileKind;
  state: "checking" | "passed" | "refused" | "unchecked";
  outcome?: string;
  item?: string;
  reason?: string;
}

export interface Standing {
  notice: Notice;
  agreed: boolean;
  /** Newest first. */
  uploads: Checked[];
}

/** What was shown or played last, with the world's pass to open its file. The pass is good for five minutes. */
export interface Found {
  thing: string;
  pass: string;
  medium: "photograph" | "recording";
  words: string;
}

const WAIT_MS = 20_000;

async function ask(at: GameAt, path: string, body: BodyInit, signal: AbortSignal | undefined): Promise<Response> {
  return fetch(new URL(`v1/private-games/${encodeURIComponent(at.gameId)}/${path}`, at.mcp), {
    method: "POST", body, redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(WAIT_MS), ...(signal ? [signal] : [])]),
    headers: { authorization: `Bearer ${at.token}`, "content-type": "application/json" },
  });
}

async function answerOf(response: Response): Promise<WorldReply> {
  const read: unknown = await response.json().catch(() => null);
  const value = isJson(read) ? read : {};
  if (response.ok) return { reached: true, value };
  return { reached: response.status < 500, value: { ok: false, status: response.status, error: "world-refused-call", ...value } };
}

/** The error is dropped on purpose: it can quote the request, which holds the game's token. */
const post = (at: GameAt, path: string, body: Json, signal?: AbortSignal): Promise<WorldReply> =>
  ask(at, path, JSON.stringify(body), signal).then(answerOf).catch(() => ({ reached: false }));

const checkedOf = (value: unknown): Checked[] =>
  isJson(value) && typeof value.uploadId === "string" && typeof value.state === "string" ? [value as unknown as Checked] : [];

/** The world's notice and what the player has sent, null when the world takes no files, or undefined when it can't be asked. */
export async function standing(at: GameAt, signal?: AbortSignal): Promise<Standing | null | undefined> {
  const { reached, value } = await post(at, "media/status", { version: 1 }, signal);
  // An older world has no such route, and one without a desk says so. A 404 can also mean that the game is gone.
  if (value?.error === "unknown-route" || value?.error === "media_desk_off") return null;
  if (!reached || !isJson(value?.notice)) return undefined;
  const { version, seenBy, checkedBy, deleting } = value.notice as unknown as Notice;
  // Nobody checks anything in a world that takes neither photos nor recordings.
  if (typeof version !== "string" || !Array.isArray(checkedBy) || checkedBy.length === 0) return null;
  return { notice: { version, seenBy, checkedBy, deleting }, agreed: value.agreed === true, uploads: (Array.isArray(value.uploads) ? value.uploads : []).flatMap(checkedOf) };
}

/** Says yes to a notice by its version, or takes the yes back. "changed" is for a notice that is no longer the world's. */
export async function agree(at: GameAt, notice: string | false, signal?: AbortSignal): Promise<"done" | "changed" | "failed"> {
  const { reached, value } = await post(at, "media/consent", { version: 1, agree: notice }, signal);
  if (reached && value.error === "media_notice_changed") return "changed";
  return reached && !value.error ? "done" : "failed";
}

/** Passes on one file and waits for its check, which can take a minute and a half. Null when no answer came back. */
export async function send(at: GameAt, kind: FileKind, bytes: Uint8Array, waitMs: number): Promise<{ checked?: Checked; reason?: string } | null> {
  try {
    const url = new URL(`v1/private-games/${encodeURIComponent(at.gameId)}/media/send?version=1&kind=${kind}`, at.mcp);
    const { reached, value } = await answerOf(await fetch(url, {
      method: "POST", body: Buffer.from(bytes), redirect: "error", signal: AbortSignal.timeout(waitMs),
      headers: { authorization: `Bearer ${at.token}`, "content-type": "application/octet-stream" },
    }));
    const [checked] = checkedOf(value?.upload);
    const reason = checked?.reason ?? (typeof value?.reason === "string" ? value.reason : undefined);
    if (!checked && !reason && !reached) return null;
    return { ...(checked ? { checked } : {}), ...(reason ? { reason } : {}) };
  } catch {
    return null;
  }
}

/** Asks again about a file still being checked. */
export async function collect(at: GameAt, uploadId: string): Promise<Checked | null> {
  const { value } = await post(at, "media/collect", { version: 1, uploadId });
  return checkedOf(value?.upload)[0] ?? null;
}

/** Deletes one thing the player brought, or one that passed and never came in. "none" is for one that isn't there, or isn't theirs. */
export async function erase(at: GameAt, which: { thing: string } | { item: string }, signal?: AbortSignal): Promise<"done" | "none" | "failed"> {
  const { reached, value } = await post(at, "media/erase", { version: 1, ...which }, signal);
  return reached && value.erased === true ? "done" : reached && value.error === "media_item_not_found" ? "none" : "failed";
}

/** Does an action as the world's tool does, where the answer keeps the pass that opens what was shown or played. */
export const actHere = (at: GameAt, action: Json, signal?: AbortSignal): Promise<WorldReply> => post(at, "act", action, signal);

/** The file of what the player just found, or null when the world won't open it. */
export async function openFound(at: GameAt, { thing, pass }: Found): Promise<{ bytes: Uint8Array; type: string } | null> {
  const response = await ask(at, "media/file", JSON.stringify({ version: 1, thing, pass, presents: "both" }), undefined);
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()), type: response.headers.get("content-type")?.split(";")[0] ?? "" };
}
