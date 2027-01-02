/** One guest per sender and conversation. */
import type { Files } from "./files.ts";
import type { Showing } from "./showing.ts";
import { newKnown, type Known, type Scene } from "./view.ts";
import { callGuest, isJson, type Json } from "./world.ts";

export interface Game {
  /** Null for a guest in a live world, where there is no game: only a place and a token. */
  gameId: string | null;
  token: string;
  /** The player's own id in the world. The model sees and sends "you" instead. */
  guestId: string | null;
  narrator: unknown;
}

export interface PendingAct {
  key: string;
  retry: string;
  reason: string;
  wish: Wish;
  call: { kind: string; args: Json };
  checkedIn: number | undefined;
}

/** One player's game in one thread. Every player has their own, so nobody else's message touches it. */
export interface Thread {
  game: Game | null;
  /** The token in the starting world, distinct from the one in the new game. */
  pendingAct?: PendingAct | undefined;
  pendingStart?: { token: string; key: string };
  /** Start or the digest of the invitation they were asked to confirm. */
  replacement?: string;
  helpedInTurn?: number;
  askedInTurn: number | null;
  /** The last question this guest was actually shown. */
  undoId?: string;
  left?: boolean;
  /** An action was sent and its result was lost. */
  resultLost: boolean;
  /** Position in this guest’s perception stream and the last delivered item. */
  newsPosition?: number;
  lastNews?: string | undefined;
  /** A lost direct action may have consumed unread news. */
  recoverNews?: boolean | undefined;
  /** Nothing is left to lose: the game was won or ended, or the world no longer knows it. */
  over: boolean;
  /** Where the player is, from the world's last look, or null when that is out of date. */
  scene: Scene | null;
  known: Known;
  /** Things named in the previous act that are still here, including those hidden by darkness. */
  recentThings?: string[];
  /** The name the others see, when the player gave one. */
  called: string | null;
  /** The other visitors this player has met in the game. */
  met: string[];
  /** Whom this player made invitations for, null for a friend they didn't name. */
  invited: (string | null)[];
  /** Their pictures and sound, or null where none can be shown. */
  showing: Showing | null;
  /** The photos and recordings they send and find, or null where the channel has none. */
  files: Files | null;
}

export const newThread = (): Thread => ({
  game: null, askedInTurn: null, resultLost: false, over: false, scene: null, known: newKnown(),
  called: null, met: [], invited: [], showing: null, files: null,
});

/** The part of an eve state handle this file needs. */
export interface Slot {
  turn?: number;
  get(): Thread;
  help?(words: string): void;
  /** Persist a start before the world can create the game. */
  checkpoint?(thread: Thread): Promise<void>;
  update(change: (thread: Thread) => Thread): void;
}

export const refuse = (error: string, reason: string): Json => ({ ok: false, error, reason });

export const UNREACHABLE = refuse(
  "world-unreachable",
  "The world could not be reached. Tell the player, and say nothing about what is in the world. They can try again soon.",
);

export interface Wish {
  do: string;
  /** What to talk about or account for on departure. */
  about?: string | undefined;
}

export async function invitation(url: string, slot: Slot, signal?: AbortSignal): Promise<{ invitation: string; expiresAt: string | null } | { refused: Json }> {
  const { game } = slot.get();
  if (!game) return { refused: refuse("no-game", "Start a private world first.") };
  const reply = await callGuest(url, "play_invite", { token: game.token }, signal);
  if (!reply.reached) return { refused: UNREACHABLE };
  const { invitation, expiresAt, error, reason } = reply.value;
  if (typeof invitation !== "string") {
    if (error === "invalid-token" || error === "unknown-game") return { refused: refuse("game-gone", "The world no longer knows this guest.") };
    const why = typeof reason === "string" ? reason : "This world can't take a friend into the game.";
    return { refused: hide(refuse("no-invitation", `${why} No invitation was made. Tell them why.`), game, slot.get().known) };
  }
  return { invitation, expiresAt: typeof expiresAt === "string" ? expiresAt : null };
}

const HIDDEN_KEYS = new Set(["gameId", "token", "guestId", "narrator", "personaId", "undoId", "invitation", "worldId", "tenantId", "timelineId"]);

/**
 * A phone number: 7 to 15 digits after a "+" or a bracketed area code, with spaces, dots, dashes or brackets
 * between them, or a plain 3-3-4 number such as 555-987-6543. Other runs of digits, a date or a puzzle's code,
 * are the world's own words and stay.
 */
const PHONE = /(?<![\w+])(?:\+\d|\(\d{2,5}\)\s?\d)(?:[\s.()-]{0,2}\d){5,14}(?!\w)|(?<![\w.+-])\d{3}([.-])\d{3}\1\d{4}(?![\w-])/g;

/** A copy without the game's id or token or any phone number, in which every other id reads as the name it stands for. */
export function hide(value: Json, game: Game, { names }: Known): Json {
  const whole = (id: string) => new RegExp(`(?<![\\w.-])${id.replace(/[^\w]/g, "\\$&")}(?![\\w-])`, "g");
  const swaps = Object.entries(names).map(([id, name]) => [whole(id), name] as const);
  const clean = (item: unknown): unknown => {
    if (typeof item === "string") {
      let text = item.replaceAll(game.token, "[hidden]");
      if (game.gameId) text = text.replaceAll(game.gameId, "[hidden]");
      if (game.guestId) text = text.replaceAll(game.guestId, "you");
      for (const [id, name] of swaps) text = text.replace(id, () => name);
      return text.replace(PHONE, "[hidden]");
    }
    if (Array.isArray(item)) return item.map(clean);
    if (!isJson(item)) return item;
    return Object.fromEntries(
      Object.entries(item).filter(([key]) => !HIDDEN_KEYS.has(key)).map(([key, inner]) => [key, clean(inner)]),
    );
  };
  return clean(value) as Json;
}

/** The world's directions for its default narrator voice, if it has one. */
export function narratorStyle(narrator: unknown): string | null {
  if (!isJson(narrator) || !Array.isArray(narrator.voices)) return null;
  const voices = narrator.voices.filter(isJson);
  const style = (voices.find((voice) => voice.id === narrator.defaultId) ?? voices[0])?.style;
  return typeof style === "string" ? style : null;
}
