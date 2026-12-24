/** One player's game in one thread: starts it, plays it, and keeps its secrets out of everything returned. */

import { actionFor, learn, lookAt, newKnown, readScene, showAnswer, showRecap, showScene, wayTo, type Known, type Scene } from "./view.ts";
import { callTool, isJson, type Json } from "./world.ts";

export interface Game {
  /** Null for a guest in a live world, where there is no game: only a place and a token. */
  gameId: string | null;
  token: string;
  /** The player's own id in the world. The model sees and sends "you" instead. */
  guestId: string | null;
  narrator: unknown;
}

/** One player's game in one thread. Every player has their own, so nobody else's message touches it. */
export interface Thread {
  game: Game | null;
  /** The turn in which this player was asked to confirm starting over. */
  askedInTurn: number | null;
  /** An action was sent and its result was lost. */
  resultLost: boolean;
  /** Nothing is left to lose: the game was won or ended, or the world no longer knows it. */
  over: boolean;
  /** Where the player is, from the world's last look, or null when that is out of date. */
  scene: Scene | null;
  known: Known;
  /** The last score the model was told. */
  score: string | null;
}

export const newThread = (): Thread => ({
  game: null, askedInTurn: null, resultLost: false, over: false, scene: null, known: newKnown(), score: null,
});

/** The part of an eve state handle this file needs. */
export interface Slot {
  get(): Thread;
  update(change: (thread: Thread) => Thread): void;
}

export const refuse = (error: string, reason: string): Json => ({ ok: false, error, reason });

export const UNREACHABLE = refuse(
  "world-unreachable",
  "The world could not be reached. Tell the player, and say nothing about what is in the world. They can try again soon.",
);

/**
 * Starts a new game for the player. Over a game still going, it first asks them. Only their own next
 * message in the thread confirms, and not when someone else's message joined that turn (`steered`).
 */
export async function startGame(url: string, slot: Slot, turn: number, steered = false): Promise<Json> {
  const { game, askedInTurn } = slot.get();
  const confirmed = askedInTurn === turn - 1 && !steered;
  // The world knows best whether anything is left to lose: a friend may have won, or the game may be gone.
  if (game && !slot.get().over && !confirmed) await look(url, slot, game, false);
  if (game && !slot.get().over && !confirmed) {
    slot.update((thread) => ({ ...thread, askedInTurn: turn }));
    return refuse(
      "confirm-first",
      "The player already has a game, and starting over ends it for good. Ask if they are sure. Call this again only if their next message says yes.",
    );
  }
  const reply = await callTool(url, "start_game", {});
  if (!reply.reached) return UNREACHABLE;
  const { gameId, token, narrator = null, answer } = reply.value;
  if (typeof gameId !== "string" || typeof token !== "string") return refuse("world-refused", "The world would not start a game.");
  const guestId = isJson(answer) && typeof answer.guestId === "string" ? answer.guestId : null;
  const started: Game = { gameId, token, guestId, narrator };
  slot.update(() => ({ ...newThread(), game: started }));
  // Everything a first reply needs, so the model has nothing left to ask for.
  return hide({ opening: reply.value.opening, goal: reply.value.goal, ...(await look(url, slot, started, true)) }, started, slot.get().known);
}

/** Whether an answer says its game was won or has ended. */
const finished = (answer: Json): boolean => typeof answer.outcome === "string" && answer.outcome !== "playing";

/** Asks the world where the player is, remembers it, and says it in names. */
async function look(url: string, slot: Slot, game: Game, full: boolean, signal?: AbortSignal): Promise<Json> {
  const reply = await callTool(url, "look", { gameId: game.gameId, token: game.token }, signal);
  if (!reply.reached) return UNREACHABLE;
  if (reply.value.ok === false || reply.value.error) return lost(slot, reply.value);
  const { scene, known } = readScene(reply.value, slot.get().known, game.guestId);
  const view = showScene(scene, known, full);
  const ended = isJson(reply.value.answer) && finished(reply.value.answer);
  slot.update((thread) => ({
    ...thread, scene, resultLost: false, over: thread.over || ended,
    known: known.described.includes(scene.place) ? known : { ...known, described: [...known.described, scene.place] },
  }));
  return view;
}

/** An answer that is an error: usually the world has forgotten the game. */
function lost(slot: Slot, value: Json): Json {
  if (value.error !== "invalid-token" && value.error !== "unknown-game") return value;
  slot.update((thread) => ({ ...thread, over: true }));
  return refuse("game-gone", "The world no longer has this game. Tell the player, and offer to start a new one.");
}

/** Something the model wants done, in the words `canDo` uses, or the player's own words to try. */
export interface Wish {
  do: string;
  /** What to talk about. */
  about?: string | undefined;
}

/**
 * Does the wishes in order. It stops where the player would want to think again: at a refusal, when
 * someone speaks, or when news comes on a walk whose steps they didn't spell out. Then it says what
 * was left undone.
 */
export async function act(url: string, slot: Slot, wishes: Wish[], signal?: AbortSignal): Promise<Json> {
  const { game, resultLost } = slot.get();
  if (!game) return NO_GAME;
  if (resultLost) {
    return refuse("look-first", "The result of the last action was lost, so it may have happened. Look before acting again.");
  }
  if (!slot.get().scene) {
    const seen = await look(url, slot, game, false, signal);
    if (!slot.get().scene) return hide(seen, game, slot.get().known);
  }
  const steps: Json[] = [];
  const left: (Wish & { walking?: boolean })[] = [...wishes];
  let now: Json = {};
  while (left.length > 0) {
    const wish = left[0]!;
    const { scene, known } = slot.get();
    const way = scene && actionFor(scene, wish.do) === null ? wayTo(scene, known, wish.do) : null;
    if (way) {
      left.splice(0, 1, ...way.map((exit) => ({ do: `go ${exit}`, walking: true })));
      if (way.length === 0) steps.push({ note: `The player is already there: ${scene!.place}.` });
      continue;
    }
    const step = await one(url, slot, game, wish, signal);
    steps.push(step.told);
    now = step.now;
    left.shift();
    if (step.stop || (wish.walking && step.fresh)) break;
  }
  const { scene, known, over } = slot.get();
  const place = over ? {} : scene ? showScene(scene, known, false) : now;
  return hide({ steps, ...(left.length > 0 ? { notDone: left.map((wish) => wish.do) } : {}), now: place }, game, known);
}

/** One action: what it brought, and whether to stop there. */
async function one(url: string, slot: Slot, game: Game, wish: Wish, signal?: AbortSignal): Promise<{ told: Json; now: Json; stop: boolean; fresh?: boolean }> {
  const before = slot.get().scene!;
  const action = actionFor(before, wish.do, wish.about?.trim());
  const seen = action ? null : lookAt(before, wish.do);
  if (seen) return { told: { did: wish.do, ...seen }, now: {}, stop: false };
  if (!action) {
    return { told: { unmatched: wish.do, at: before.place }, now: {}, stop: true };
  }
  const reply = await callTool(url, "act", { action, gameId: game.gameId, token: game.token }, signal);
  if (!reply.reached) {
    slot.update((thread) => ({ ...thread, resultLost: true, scene: null }));
    const told = refuse("result-lost", `The world did not answer, so "${wish.do}" may or may not have happened. Look before acting again.`);
    return { told, now: {}, stop: true };
  }
  const { value } = reply;
  if (value.ok === false || value.error) return { told: lost(slot, value), now: {}, stop: true };
  const answer = isJson(value.answer) ? value.answer : value;
  const over = finished(answer);
  slot.update((thread) => ({ ...thread, askedInTurn: null, over: over || thread.over, scene: null }));
  const arrived = await look(url, slot, game, false, signal);
  const after = slot.get().scene;
  const now = after ? {} : { note: "The action was answered, but where the player is now could not be read. Look before describing it." };
  const { score, rank, ...told } = showAnswer(answer, action);
  const news = Array.isArray(told.told) ? (told.told as string[]) : [];
  const refused = Boolean(told.refused) || isJson(answer.refusal);
  const moved = action.kind === "move" && !refused;
  const fresh = moved && news.some((line) => !slot.get().known.told.includes(line));
  if (after) slot.update((thread) => ({ ...thread, known: learn(thread.known, answer, action, before, after, news) }));
  const scored = typeof score === "string" && score !== (slot.get().score ?? score.replace(/^\S+/, "0"));
  if (typeof score === "string") slot.update((thread) => ({ ...thread, score }));
  return {
    now,
    stop: Boolean(told.refused || told.said || over || !after),
    fresh,
    told: {
      [refused ? "tried" : "did"]: wish.do, ...told,
      ...(scored || over ? { score, rank } : {}),
      ...(moved && after ? { place: arrived.place, description: arrived.description, here: arrived.here, people: arrived.people } : {}),
    },
  };
}

const NO_GAME = refuse("no-game", "No game has started in this conversation. Start one.");

/** The tools that read: look, recap, why and hint. */
export async function ask(url: string, slot: Slot, tool: string, args: Json, signal?: AbortSignal): Promise<Json> {
  const { game, known } = slot.get();
  if (!game) return NO_GAME;
  if (tool === "look") return hide(await look(url, slot, game, true, signal), game, slot.get().known);
  const reply = await callTool(url, tool, { ...args, gameId: game.gameId, token: game.token }, signal);
  if (!reply.reached) return UNREACHABLE;
  if (reply.value.error) return hide(lost(slot, reply.value), game, slot.get().known);
  return hide(tool === "recap" ? showRecap(reply.value, known) : reply.value, game, slot.get().known);
}

const HIDDEN_KEYS = new Set(["gameId", "token", "guestId", "narrator"]);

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
