/** One player's game in one thread: starts it, plays it, and keeps its secrets out of everything returned. */

import { newFiles, type Files } from "./files.ts";
import { restarted, saw, type Showing } from "./showing.ts";
import { actHere, type Found } from "./world-files.ts";
import { actionFor, learn, lookAt, newKnown, readScene, same, showAnswer, showPerception, showRecap, showScene, wayTo, type Known, type Scene } from "./view.ts";
import { callTool, isJson, type Json, type WorldReply } from "./world.ts";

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
  /** Someone else is in this game, or was invited to it. */
  shared: boolean;
  /** How far into the world's feed of what this player perceived the model has been told. */
  after: number;
  /** The name the others see, when the player gave one. */
  called: string | null;
  /** The names people go by, for those the world only numbers, such as "Visitor 1". */
  aliases: Record<string, string>;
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
  game: null, askedInTurn: null, resultLost: false, over: false, scene: null, known: newKnown(), score: null,
  shared: false, after: 0, called: null, aliases: {}, met: [], invited: [], showing: null, files: null,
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

/** One call on the player's own game, with everyone in the answer under the name they go by. */
async function ownCall(url: string, slot: Slot, game: Game, tool: string, args: Json = {}, signal?: AbortSignal): Promise<WorldReply> {
  const reply = await callTool(url, tool, { ...args, gameId: game.gameId, token: game.token }, signal);
  return reply.reached ? { reached: true, value: renamed(reply.value, slot.get().aliases) as Json } : reply;
}

/** Remembers the other visitors among these people by name. */
function meet(slot: Slot, game: Game, people: unknown[]): void {
  const names = people.filter(isJson).flatMap(({ id, kind, name }) => (kind === "visitor" && id !== game.guestId && typeof name === "string" ? [name] : []));
  const met = [...new Set([...slot.get().met, ...names])];
  if (met.length > slot.get().met.length) slot.update((thread) => ({ ...thread, met }));
}

function renamed(value: unknown, aliases: Record<string, string>): unknown {
  const swaps = Object.entries(aliases);
  if (swaps.length === 0) return value;
  if (typeof value === "string") return swaps.reduce((text, [from, to]) => text.replace(new RegExp(`\\b${from}\\b`, "g"), () => to), value);
  if (Array.isArray(value)) return value.map((item) => renamed(item, aliases));
  return isJson(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renamed(item, aliases)])) : value;
}

/** Starts a new game for the player. */
export const startGame = (url: string, slot: Slot, turn: number, steered = false, called?: string): Promise<Json> =>
  begin(url, slot, turn, steered, "start_game", {}, { called: called ?? null });

/** Puts the player in a friend's game, with the world's own invitation to it. */
export const joinGame = (url: string, slot: Slot, turn: number, steered: boolean, invitation: string, called?: string, aliases: Record<string, string> = {}): Promise<Json> =>
  begin(url, slot, turn, steered, "join_game", { invitation }, { called: called ?? null, aliases, shared: true });

const NOT_BEGUN: Record<string, string> = {
  "name-invalid": "That name can't be used. Ask what else they want to be called.",
  "name-taken": "Someone in the game already has that name. Ask what else they want to be called.",
  "invitation-refused": "This invitation can't be used any more. Say so, and that their friend can ask for a new one. They can also start a game of their own.",
  "game-finished": "Their friend's game has already ended. Say so, and offer to start a new one of their own.",
};

/**
 * Begins a game, new or a friend's. Over a game still going, it first asks the player. Only their own next
 * message in the thread confirms, and not when someone else's message joined that turn (`steered`).
 */
async function begin(url: string, slot: Slot, turn: number, steered: boolean, tool: string, args: Json, as: Partial<Thread>): Promise<Json> {
  const { game, askedInTurn } = slot.get();
  const confirmed = askedInTurn === turn - 1 && !steered;
  // The world knows best whether anything is left to lose: a friend may have won, or the game may be gone.
  if (game && !slot.get().over && !confirmed) await look(url, slot, game, false);
  if (game && !slot.get().over && !confirmed) {
    slot.update((thread) => ({ ...thread, askedInTurn: turn }));
    return refuse(
      "confirm-first",
      `The player already has a game, and ${tool === "join_game" ? "joining another" : "starting over"} ends it for good. Ask if they are sure. Call this again only if their next message says yes.`,
    );
  }
  const reply = await callTool(url, tool, { ...args, ...(as.called ? { name: as.called } : {}) });
  if (!reply.reached) return UNREACHABLE;
  const { gameId, token, narrator = null, answer, error } = reply.value;
  if (typeof error === "string" && NOT_BEGUN[error]) return refuse(error, NOT_BEGUN[error]);
  if (typeof gameId !== "string" || typeof token !== "string") return refuse("world-refused", "The world would not start a game.");
  const guestId = isJson(answer) && typeof answer.guestId === "string" ? answer.guestId : null;
  const started: Game = { gameId, token, guestId, narrator };
  slot.update(({ showing, files }) => ({ ...newThread(), ...as, game: started, showing: restarted(showing), files: files && newFiles() }));
  // Everything a first reply needs, so the model has nothing left to ask for.
  return hide({ opening: reply.value.opening, goal: reply.value.goal, ...(await look(url, slot, started, true, undefined, "looked")) }, started, slot.get().known);
}

/** Whether an answer says its game was won or has ended. */
const finished = (answer: Json): boolean => typeof answer.outcome === "string" && answer.outcome !== "playing";

/** Asks the world where the player is, remembers it, and says it in names. `how` is set when the player is to be shown it. */
async function look(url: string, slot: Slot, game: Game, full: boolean, signal?: AbortSignal, how?: "looked" | "checked"): Promise<Json> {
  const reply = await ownCall(url, slot, game, "look", {}, signal);
  if (!reply.reached) return UNREACHABLE;
  if (reply.value.ok === false || reply.value.error) return lost(slot, reply.value);
  if (Array.isArray(reply.value.people)) meet(slot, game, reply.value.people);
  const { scene, known } = readScene(reply.value, slot.get().known, game.guestId, slot.get().files?.ready);
  const view = showScene(scene, known, full);
  const ended = isJson(reply.value.answer) && finished(reply.value.answer);
  slot.update((thread) => ({
    ...thread, scene, resultLost: false, over: thread.over || ended,
    showing: how ? saw(thread.showing, reply.value.answer, how) : thread.showing,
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
 * was left undone. `opens` gets the pass to a photo or recording they view or play, where the channel can show it.
 */
export async function act(url: string, slot: Slot, wishes: Wish[], signal?: AbortSignal, opens?: (found: Found) => void): Promise<Json> {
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
    const step = await one(url, slot, game, wish, signal, opens);
    steps.push(step.told);
    now = step.now;
    left.shift();
    if (step.then) left.unshift({ do: step.then });
    if (step.stop || (wish.walking && step.fresh)) break;
  }
  const { scene, known, over } = slot.get();
  const place = over ? {} : scene ? showScene(scene, known, false) : now;
  return hide({ steps, ...(left.length > 0 ? { notDone: left.map((wish) => wish.do) } : {}), now: place }, game, known);
}

/** One action: what it brought, whether to stop there, and what goes with it (`then`). */
async function one(
  url: string, slot: Slot, game: Game, wish: Wish, signal?: AbortSignal, opens?: (found: Found) => void,
): Promise<{ told: Json; now: Json; stop: boolean; fresh?: boolean; then?: string }> {
  const before = slot.get().scene!;
  const action = actionFor(before, wish.do, wish.about?.trim());
  const seen = action ? null : lookAt(before, wish.do);
  // Looking around is a look like any other, and its answer is asked for when a picture needs it.
  if (seen?.here) slot.update(({ showing, ...thread }) => ({ ...thread, showing: showing && { ...showing, turn: { ...showing.turn, looked: true } } }));
  if (seen) return { told: { did: wish.do, ...seen }, now: {}, stop: false };
  if (!action) {
    return { told: { unmatched: wish.do, at: before.place }, now: {}, stop: true };
  }
  const { leave, ...sent } = action;
  // The world's tool keeps the pass to a file from whoever reads its answer, and the world's own route gives it.
  const reply = opens && game.gameId && sent.kind === "play" && sent.objectId
    ? await actHere({ mcp: url, gameId: game.gameId, token: game.token }, sent, signal).then((given): WorldReply =>
        given.reached ? { reached: true, value: renamed(given.value, slot.get().aliases) as Json } : given)
    : await ownCall(url, slot, game, "act", { action: sent }, signal);
  if (!reply.reached) {
    slot.update((thread) => ({ ...thread, resultLost: true, scene: null }));
    const told = refuse("result-lost", `The world did not answer, so "${wish.do}" may or may not have happened. Look before acting again.`);
    return { told, now: {}, stop: true };
  }
  const { value } = reply;
  if (value.ok === false || value.error) return { told: lost(slot, value), now: {}, stop: true };
  const answer = isJson(value.answer) ? value.answer : value;
  const over = finished(answer);
  slot.update((thread) => ({
    ...thread, askedInTurn: null, over: over || thread.over, scene: null, showing: saw(thread.showing, answer, "acted"),
    files: thread.files && sent.kind === "bring" && !isJson(answer.refusal)
      ? { ...thread.files, ready: thread.files.ready.filter(({ item }) => item !== sent.item), brought: [...thread.files.brought, String(sent.item)] }
      : thread.files,
  }));
  const media = isJson(answer.media) ? answer.media : null;
  if (media && typeof media.pass === "string" && (media.medium === "photograph" || media.medium === "recording")) {
    opens?.({ thing: String(sent.objectId), pass: media.pass, medium: media.medium, words: typeof media.words === "string" ? media.words : "" });
  }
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
  // Leaving a file here is taking it out and setting it down, under whatever name the world gave it.
  const mine = leave && !refused ? after?.things.find(({ id, carried }) => carried && !before.things.some((thing) => thing.id === id)) : undefined;
  const then = mine && Object.keys(after!.actions).find((label) => same(label, `drop ${mine.name}`));
  return {
    now,
    ...(then ? { then } : {}),
    // The world opens a file only until the player's next action, so nothing more is done once one is shown.
    stop: Boolean(told.refused || told.said || over || !after || media),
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
  if (tool === "look") return hide(await look(url, slot, game, true, signal, "looked"), game, slot.get().known);
  const reply = await ownCall(url, slot, game, tool, args, signal);
  if (!reply.reached) return UNREACHABLE;
  if (reply.value.error) return hide(lost(slot, reply.value), game, slot.get().known);
  return hide(tool === "recap" ? showRecap(reply.value, known) : reply.value, game, slot.get().known);
}

/** Asks where the player is for the media desk alone, when their message brought no answer to show. */
export async function check(url: string, slot: Slot, signal?: AbortSignal): Promise<void> {
  const { game } = slot.get();
  if (game) await look(url, slot, game, false, signal, "checked");
}

/**
 * What the others in a shared game did that this player perceived since the last answer, from the world's own
 * feed for them. What came of the player's own action is left out, since its answer told it, unless that
 * answer was lost. When the feed can't be read, it all waits for the next answer.
 */
export async function news(url: string, slot: Slot, signal?: AbortSignal): Promise<Json> {
  const { game, shared, after, resultLost, scene, over } = slot.get();
  if (!game || !shared) return {};
  // Someone may have moved things where this player could not see it, so the next action looks first.
  if (scene) slot.update((thread) => ({ ...thread, scene: null }));
  const reply = await ownCall(url, slot, game, "wait_for_perceptions", { after }, signal);
  if (!reply.reached || !Array.isArray(reply.value.perceptions)) return {};
  const entries = reply.value.perceptions.filter(isJson);
  if (entries.length === 0) return {};
  meet(slot, game, entries.map(({ perception }) => isJson(perception) && perception.person));
  // An entry that is its own cause is someone else's doing. One that names an earlier position is the player's.
  const fresh = entries.filter((entry) => resultLost || entry.cause === entry.position);
  const won = fresh.some(({ perception }) => isJson(perception) && perception.kind === "won");
  slot.update((thread) => ({ ...thread, after: Math.max(after, ...entries.map(({ position }) => Number(position))), over: over || won }));
  const since = fresh.map(({ perception }) => showPerception(perception)).filter((line) => line !== null);
  return since.length > 0 ? hide({ since, ...(won ? { gameOver: "won" } : {}) }, game, slot.get().known) : {};
}

/** The world's own invitation to the player's game, for one friend, or why there is none. */
export async function invitation(url: string, slot: Slot, signal?: AbortSignal): Promise<{ invitation: string; expiresAt: string | null } | { refused: Json }> {
  const { game } = slot.get();
  if (!game) return { refused: NO_GAME };
  const reply = await ownCall(url, slot, game, "invite", {}, signal);
  if (!reply.reached) return { refused: UNREACHABLE };
  const { invitation, expiresAt, error, reason } = reply.value;
  if (typeof invitation !== "string") {
    if (error === "invalid-token" || error === "unknown-game") return { refused: lost(slot, reply.value) };
    const why = typeof reason === "string" ? reason : "This world can't take a friend into the game.";
    return { refused: hide(refuse("no-invitation", `${why} No invitation was made. Tell them why.`), game, slot.get().known) };
  }
  slot.update((thread) => ({ ...thread, shared: true }));
  return { invitation, expiresAt: typeof expiresAt === "string" ? expiresAt : null };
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
