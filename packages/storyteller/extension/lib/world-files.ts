/** Guest file routes use the same scope and bearer as guest play. No file crosses the model boundary. */

import { isJson, type Json, type WorldReply } from "./world.ts";

export type FileKind = "photo" | "sound";

/** One player's game, as its routes name it. */
export interface GameAt {
  /** The world's MCP address. Its other routes are beside it. */
  mcp: string;
  gameId: string | null;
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

/** The event the world verifies against the viewer's credential. */
export interface Found {
  event: string;
  medium: "photograph" | "recording";
  words: string;
}

const WAIT_MS = 20_000;

/** Read scope from the world, never from tool arguments or an unverified token. */
export async function scopeOf(at: GameAt, signal: AbortSignal) {
  const response = await fetch(new URL("v1/private-games/guest", at.mcp), {
    headers: { authorization: `Bearer ${at.token}` }, redirect: "error", signal,
  });
  if (!response.ok) throw new Error("Guest unavailable");
  const { tenantId, worldId, timelineId, spaceId } = (await response.json()).scope;
  if (![tenantId, worldId, timelineId, spaceId].every(id => typeof id === "string" && id)
    || (at.gameId && at.gameId !== worldId)) throw new Error("Invalid guest scope");
  return { tenantId, worldId, timelineId, spaceId };
}

export async function ask(at: GameAt, path: string, body: Json, abort?: AbortSignal): Promise<Response> {
  const signal = AbortSignal.any([AbortSignal.timeout(WAIT_MS), ...(abort ? [abort] : [])]);
  const scope = await scopeOf(at, signal);
  return fetch(new URL(`v1/runtime/${path}`, at.mcp), {
    method: "POST", body: JSON.stringify({ ...body, ...scope }), redirect: "error", signal,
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
  ask(at, path, body, signal).then(answerOf).catch(() => ({ reached: false }));

const checkedOf = (value: unknown): Checked[] =>
  isJson(value) && typeof value.uploadId === "string" && typeof value.state === "string" ? [value as unknown as Checked] : [];

/** How a world says that it takes no files. Engines from before clockgrove/clockgrove#2854 say `media_desk_off`. */
const TAKES_NONE = new Set(["unknown-route", "media_desk_off", "media_uploads_off"]);

/** The world's notice and what the player has sent, null when the world takes no files, or undefined when it can't be asked. */
export async function standing(at: GameAt, signal?: AbortSignal): Promise<Standing | null | undefined> {
  const { reached, value } = await post(at, "media/status", { version: 1 }, signal);
  // A world that takes no files says so, or has no such route. A 404 can also mean that the game is gone.
  if (TAKES_NONE.has(String(value?.error))) return null;
  if (!reached || !isJson(value?.notice)) return undefined;
  const { version, seenBy, checkedBy, deleting } = value.notice as unknown as Notice;
  // Nobody checks anything in a world that takes neither photos nor recordings.
  if (!Array.isArray(checkedBy) || checkedBy.length === 0) return null;
  if (![version, seenBy, deleting].every(field => typeof field === "string" && field.trim())
    || !checkedBy.every(check => check && typeof check.service === "string" && typeof check.does === "string")) return undefined;
  return { notice: { version, seenBy, checkedBy, deleting }, agreed: value.agreed === true, uploads: (Array.isArray(value.uploads) ? value.uploads : []).flatMap(checkedOf) };
}

/** Says yes to a notice by its version, or takes the yes back. "changed" is for a notice that is no longer the world's. */
export async function agree(at: GameAt, notice: string | false, signal?: AbortSignal): Promise<"done" | "changed" | "failed"> {
  const { reached, value } = await post(at, "media/consent", { version: 1, agree: notice }, signal);
  if (reached && value.error === "media_notice_changed") return "changed";
  return reached && value.agreed === (notice !== false) ? "done" : "failed";
}

/** Passes on one file and waits for its check, which can take a minute and a half. Null when no answer came back. */
export async function send(at: GameAt, kind: FileKind, bytes: Uint8Array, waitMs: number): Promise<{ checked?: Checked; reason?: string } | null> {
  try {
    const signal = AbortSignal.timeout(waitMs);
    const query = new URLSearchParams({ version: "1", ...await scopeOf(at, signal), kind });
    const url = new URL(`v1/runtime/media/send?${query}`, at.mcp);
    const { reached, value } = await answerOf(await fetch(url, {
      method: "POST", body: Buffer.from(bytes), redirect: "error", signal,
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

/** Only the world can open a particular event for this guest. */
export async function openFound(at: GameAt, { event, medium }: Found): Promise<{ bytes: Uint8Array; type: string } | null> {
  const response = await ask(at, "media/file", { version: 1, event, presents: "both" });
  const type = response.headers.get("content-type")?.split(";")[0] ?? "";
  if (!response.ok || !type.startsWith(medium === "photograph" ? "image/" : "audio/")) {
    await response.body?.cancel();
    return null;
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()), type };
}
