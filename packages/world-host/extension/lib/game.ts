/** One thread's game: starts it, plays it, and keeps its secrets out of everything returned. */

import { callTool, isJson, type Json } from "./world.ts";

export interface Game {
  gameId: string;
  token: string;
  /** The player's own id in the world. The model sees and sends "you" instead. */
  guestId: string | null;
  narrator: unknown;
}

export interface Thread {
  game: Game | null;
  /** The turn in which the player was asked to confirm starting over. */
  askedInTurn: number | null;
  /** An action was sent and its result was lost. */
  resultLost: boolean;
  /** Nothing is left to lose: the game was won or ended, or the world no longer knows it. */
  over: boolean;
}

export const newThread = (): Thread => ({ game: null, askedInTurn: null, resultLost: false, over: false });

/** The part of an eve state handle this file needs. */
export interface Slot {
  get(): Thread;
  update(change: (thread: Thread) => Thread): void;
}

const refuse = (error: string, reason: string): Json => ({ ok: false, error, reason });

const UNREACHABLE = refuse(
  "world-unreachable",
  "The world could not be reached. Tell the player, and say nothing about what is in the world. They can try again soon.",
);

export async function startGame(url: string, slot: Slot, turn: number): Promise<Json> {
  const { game, over, askedInTurn } = slot.get();
  if (game && !over && askedInTurn !== turn - 1) {
    slot.update((thread) => ({ ...thread, askedInTurn: turn }));
    return refuse(
      "confirm-first",
      "The player already has a game, and starting over ends it for good. Ask if they are sure. Call this again only if their next message says yes.",
    );
  }
  const reply = await callTool(url, "start_game", {});
  if (!reply.reached) return UNREACHABLE;
  const { gameId, token, narrator = null, answer } = reply.value;
  if (typeof gameId !== "string" || typeof token !== "string") return hide(reply.value, null);
  const guestId = isJson(answer) && typeof answer.guestId === "string" ? answer.guestId : null;
  const started: Game = { gameId, token, guestId, narrator };
  slot.update(() => ({ ...newThread(), game: started }));
  return hide(reply.value, started);
}

export async function play(url: string, slot: Slot, tool: string, args: Json, signal?: AbortSignal): Promise<Json> {
  const { game, resultLost } = slot.get();
  if (!game) return refuse("no-game", "No game has started in this conversation. Start one.");
  const acting = tool === "act";
  if (acting && resultLost) {
    return refuse("look-first", "The result of the last action was lost, so it may have happened. Look before acting again.");
  }
  // When a world's `act` accepts an action key, add it here (clockgrove/clockgrove#1876).
  const sent = { ...(showYou(args, game.guestId) as Json), gameId: game.gameId, token: game.token };
  const reply = await callTool(url, tool, sent, signal);
  if (!reply.reached) {
    if (!acting) return UNREACHABLE;
    slot.update((thread) => ({ ...thread, resultLost: true }));
    return refuse("result-lost", "The world did not answer, so the action may or may not have happened. Look before acting again.");
  }
  const { value } = reply;
  if (value.error === "invalid-token" || value.error === "unknown-game") {
    slot.update((thread) => ({ ...thread, over: true }));
    return refuse("game-gone", "The world no longer has this game. Tell the player, and offer to start a new one.");
  }
  if (tool === "look" && value.ok !== false) slot.update((thread) => ({ ...thread, resultLost: false }));
  if (acting) slot.update((thread) => ({ ...thread, askedInTurn: null }));
  if (typeof value.outcome === "string" && value.outcome !== "playing") slot.update((thread) => ({ ...thread, over: true }));
  return hide(value, game);
}

const HIDDEN_KEYS = new Set(["gameId", "token", "guestId", "narrator"]);

/** A copy without the game's id or token, in which the player's own id reads "you". */
export function hide(value: Json, game: Game | null): Json {
  const clean = (item: unknown): unknown => {
    if (typeof item === "string" && game) {
      const text = item.replaceAll(game.token, "[hidden]").replaceAll(game.gameId, "[hidden]");
      return game.guestId ? text.replaceAll(game.guestId, "you") : text;
    }
    if (Array.isArray(item)) return item.map(clean);
    if (!isJson(item)) return item;
    return Object.fromEntries(
      Object.entries(item).filter(([key]) => !HIDDEN_KEYS.has(key)).map(([key, inner]) => [key, clean(inner)]),
    );
  };
  return clean(value) as Json;
}

/** Turns "you" back into the player's own id where the model names a character. */
function showYou(value: unknown, guestId: string | null): unknown {
  if (!isJson(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      key === "characterId" && inner === "you" && guestId ? guestId : showYou(inner, guestId),
    ]),
  );
}

/** The world's directions for its default narrator voice, if it has one. */
export function narratorStyle(narrator: unknown): string | null {
  if (!isJson(narrator) || !Array.isArray(narrator.voices)) return null;
  const voices = narrator.voices.filter(isJson);
  const style = (voices.find((voice) => voice.id === narrator.defaultId) ?? voices[0])?.style;
  return typeof style === "string" ? style : null;
}
