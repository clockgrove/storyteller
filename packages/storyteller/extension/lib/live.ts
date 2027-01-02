/**
 * A player in a live world: a shared place on its own clock. An action can itself return the
 * place and what went on since the last call. The storyteller keeps no clock and no
 * rule about who stays: the world holds the guest, and says what became of them.
 */

import { createHash, randomUUID } from "node:crypto";

import { hide, newThread, refuse, UNREACHABLE, type Game, type PendingAct, type Slot, type Wish } from "./game.ts";
import { callFor, departureItems, freeAttempt, leftBehind, listedAction, readNews, readPlace, shorten, showPlace, spoken, toldPlace, type News, type Recent } from "./live-view.ts";
import { newFiles } from "./files.ts";
import { successful, type Radio } from "./turn-media.ts";
import { restarted, saw, visibleTurn } from "./showing.ts";
import type { Found } from "./world-files.ts";
import { list, lookAt, NO_RULE, text, wayTo, type Scene } from "./view.ts";
import { callGuest, isJson, type Json } from "./world.ts";

type KeepRadio = (result?: Radio) => void;

const NOT_IN = refuse("not-in-yet", "The player is not in this world yet. Let them in with the start tool.");
const GONE = refuse("guest-gone", "The world no longer knows this guest. Tell the player, and offer to let them in as a new guest.");
/** The world took the guest out of the place, by its own rule. Going back in is the player's choice, never this file's. */
const AWAY = refuse("sent-away", "The world has taken the player out of the place, so they are not there now. Tell them. Use the start tool to ask the world to let them back in only when they want that.");
const LOOK_FIRST = refuse("look-first", "The result of the last action was lost, so it may have happened. Look before acting again.");

/** The world no longer takes the guest's token. */
const unknown = (value: Json) => value.error === "invalid-token" || value.status === 401;
const failed = (value: Json) => value.ok === false || Boolean(value.error);

/** Darkness alone cannot tell us whether another guest walked away with the light. */
function rememberFloor(before: Scene, after: Scene, evidence: { dropped?: unknown; extinguished?: boolean; found?: Json[] } = {}) {
  if (!after.darkFloor || before.placeId !== after.placeId) return;
  const floor = new Map((before.darkFloor ?? []).map(({ id, name }) => [id, name]));
  for (const thing of before.things) {
    if (thing.id === evidence.dropped || (evidence.extinguished && !thing.carried)) floor.set(thing.id, thing.name);
  }
  for (const item of evidence.found ?? []) {
    if (text(item.id)) floor.set(text(item.id), text(item.name));
  }
  for (const thing of after.things) floor.delete(thing.id);
  after.darkFloor = Array.from(floor, ([id, name]) => ({ id, name }));
}

/** Keep only a fingerprint, including event IDs so repeated words stay distinct. */
function newsMark(item: Json): string {
  return createHash("sha256").update(JSON.stringify(item.eventIds ?? item)).digest("base64url");
}

/** Takes in an answer that shows the place: remembers it, and says what went on. */
function takeIn(slot: Slot, look: Json, answer: Json, outcome?: Json, full = true, first?: { catchUp: Recent; boundary: number }): { recent: Recent; problem?: Json } {
  const { known: before, game, recoverNews } = slot.get();
  // While history is offline, leave newer items in the journal for ordered delivery.
  if (recoverNews) answer = { ...answer, items: [] };
  const { scene, known } = readPlace(look, answer.may, before, game?.guestId ?? null);
  const { files, showing, scene: previous } = slot.get();
  if (previous && !outcome) rememberFloor(previous, scene);
  for (const { called, item } of files?.ready ?? []) {
    for (const label of [`leave ${called} here`, `take out ${called}`]) scene.actions[label] = { kind: "bring", args: { item } };
  }
  if (showing && game && !answer.unobserved) {
    const turn = visibleTurn(look, answer, game.guestId, scene);
    slot.update(thread => ({ ...thread, showing: saw(showing, turn, outcome ? "acted" : full ? "looked" : "checked") }));
  }
  const undo = isJson(look.undo) ? look.undo : null;
  const undoId = undo?.needsYou === true ? text(undo.undoId) : undefined;
  const visitors = list(look.people).filter(({ id }) => id !== game?.guestId).map(({ name }) => text(name));
  const items = readNews(answer, scene, before.names);
  const journal = list(answer.items);
  const last = journal.at(-1);
  // The perception stream can also see an event arriving just after an empty look.
  const { lastNews } = slot.get();
  const overlap = lastNews ? journal.findIndex(item => Array.isArray(item.eventIds) && item.eventIds.length && newsMark(item) === lastNews) : -1;
  if (overlap >= 0) {
    items.news.splice(0, overlap + 1);
    if (first) first.boundary = Math.max(0, first.boundary - overlap - 1);
  }
  if (first) {
    let boundary = first.boundary;
    // On arrival, speech from someone at the destination can mark the
    // beginning of the step's news even when go has no event ID.
    if (previous && previous.placeId !== scene.placeId && boundary === items.news.length) {
      const arrival = journal.slice(overlap + 1).findIndex(({ speech }) => {
        if (!isJson(speech) || !isJson(speech.speaker)) return false;
        const id = speech.speaker.id;
        return scene.people.some(person => person.id === id) && !previous.people.some(person => person.id === id);
      });
      if (arrival >= 0) boundary = arrival;
    }
    Object.assign(first.catchUp, shorten({ news: items.news.splice(0, boundary), missed: items.missed }));
    items.missed = [];
  }
  const recent = shorten(outcome ? readTold(items, outcome) : items);
  if (list(look.acts).length) Object.assign(recent, { acts: look.acts });
  if (undo) Object.assign(recent, { undo: { needsYou: Boolean(undoId), askedBy: undo.askedBy } });
  const problem = isJson(answer.unobserved) && !isJson(answer.may)
    ? refuse("unobserved", text(answer.unobserved.reason) || "The world could not say what the player can do here just now.")
    : undefined;
  slot.update(thread => ({
    ...thread, undoId, met: game?.gameId ? [...new Set([...thread.met, ...visitors])] : [],
    scene: problem ? null : scene, known, resultLost: false, over: false,
    // An empty answer cannot establish a starting point for an older save.
    ...(last && { newsPosition: (thread.newsPosition ?? 0) + journal.length - (overlap + 1) }),
    lastNews: last ? newsMark(last) : thread.lastNews,
  }));
  return { recent, problem };
}

function together(earlier: Recent, later: Recent): Recent {
  const combined = shorten({
    news: [...earlier.since, ...later.since],
    missed: [...earlier.missed ?? [], ...later.missed ?? []],
  });
  const leftOut = (earlier.leftOut ?? 0) + (later.leftOut ?? 0) + (combined.leftOut ?? 0);
  return { ...later, ...combined, ...(leftOut ? { leftOut } : {}) };
}

/** The first action also reads the backlog. Keep its own event and later effects on the step. */
function actionBoundary(items: Json[], outcome: Json, privateExit?: string): number {
  const at = items.findIndex(item => typeof outcome.eventId === "string" && Array.isArray(item.eventIds) && item.eventIds.includes(outcome.eventId));
  if (at >= 0) return at;
  const reply = outcome.reply;
  if (isJson(reply)) {
    const said = items.findLastIndex(item => isJson(item.speech) && item.speech.text === reply.text);
    if (said >= 0) return said;
  }
  // Older private journals give the action line and its effects as plain text.
  // Without a journal line, untagged effects belong to the step itself.
  if (privateExit && outcome.status === "committed" && items.every(item => !item.category && !item.eventIds)) {
    const move = items.findLastIndex(item => item.text === `go ${privateExit}`);
    if (move >= 0) return move;
    if (items.every(item => !item.speech)) return 0;
  }
  return items.length;
}

/** The place as it is now, remembered as told. */
function show(slot: Slot, full: boolean): Json {
  const { scene, known } = slot.get();
  if (!scene) return { note: "Where the player is now could not be read. Look before describing it." };
  slot.update((thread) => ({ ...thread, known: toldPlace(known, scene) }));
  return showPlace(scene, known, full);
}

/** The names of whoever an answer speaks of, which can have left the place since. */
const clean = (slot: Slot, value: Json, before: Record<string, string>): Json => {
  const { game, known } = slot.get();
  return game ? hide(value, game, { ...known, names: { ...before, ...known.names } }) : value;
};

function fresh(slot: Slot) {
  const { showing, files } = slot.get();
  return { ...newThread(), newsPosition: 0, showing: restarted(showing), files: files && newFiles() };
}

/** Admission stands even when the world cannot describe the first view. */
function welcome(slot: Slot, look: Json, value: Json, returning = false): Json {
  const { recent, problem } = takeIn(slot, look, value);
  const guidance = returning && !problem ? {} : { howTo: value.howTo };
  // Ending conditions can give away a puzzle. Only the game's public introduction belongs here.
  const goals = list(value.goals).flatMap(({ game }) =>
    isJson(game) && typeof game.name === "string" && typeof game.about === "string"
      ? [{ game: { name: game.name, about: game.about } }]
      : []);
  return { ...recent, ...guidance, ...(goals.length ? { goals } : {}), ...(problem ?? show(slot, true)) };
}

/** Joins as a new guest, or as the same one again when `game` is given. A return keeps the private world id. */
async function join(url: string, slot: Slot, game: Game | null, signal?: AbortSignal): Promise<{ refused: Json } | { admitted: Json }> {
  const reply = await callGuest(url, "play_join", game ? { token: game.token } : {}, signal);
  const value = reply.value ?? {};
  // A guest the world let in and then refused keeps its token, so that the next try is the same guest.
  const token = typeof value.token === "string" ? value.token : game?.token;
  if (token && (token !== game?.token || !failed(value))) {
    const guestId = typeof value.personaId === "string" ? value.personaId : (game?.guestId ?? null);
    const narrator = value.narrator ?? game?.narrator ?? null;
    slot.update((thread) => ({ ...(game ? thread : fresh(slot)), left: false, game: { gameId: game?.gameId ?? null, token, guestId, narrator } }));
  }
  if (!reply.reached) return { refused: UNREACHABLE };
  if (unknown(value)) {
    slot.update((thread) => ({ ...thread, pendingAct: undefined, over: true }));
    return { refused: GONE };
  }
  if (failed(value) || !token || !isJson(value.look)) {
    return { refused: refuse("not-let-in", text(value.reason) || "The world did not let the player in just now. Tell them.") };
  }
  return { admitted: welcome(slot, value.look, value, Boolean(game)) };
}

/** Reads the place as it is now, and what went on since the last call. */
async function arrive(url: string, slot: Slot, game: Game, signal?: AbortSignal, full = false): Promise<{ refused: Json } | { recent: Recent }> {
  if (slot.get().left) {
    return { refused: refuse("left-world", "The player left this world. Ask if they want to come back. If they do, use the return tool to bring them back as the same guest.") };
  }
  const { recoverNews, newsPosition, lastNews, known } = slot.get();
  const reply = await callGuest(url, "play_look", { token: game.token }, signal);
  if (!reply.reached) return { refused: UNREACHABLE };
  if (unknown(reply.value)) {
    slot.update((thread) => ({ ...thread, pendingAct: undefined, over: true }));
    return { refused: GONE };
  }
  if (reply.value.error === "not-joined") {
    slot.update((thread) => ({ ...thread, scene: null, known: { ...thread.known, found: undefined } }));
    return { refused: AWAY };
  }
  if (failed(reply.value)) return { refused: refuse("world-refused", text(reply.value.reason) || "The world would not answer just now. Tell the player.") };
  if (!isJson(reply.value.look)) return { refused: UNREACHABLE };
  // A key cannot tell us if the action reached the world. Only read the journal.
  const stream = recoverNews && newsPosition !== undefined
    ? await callGuest(url, "play_view_perceptions", { token: game.token, after: newsPosition }, signal)
    : undefined;
  const pending = stream && (!stream.reached || !Array.isArray(stream.value.items));
  if (recoverNews && !pending) slot.update(thread => ({ ...thread, recoverNews: undefined }));
  const { recent, problem } = takeIn(slot, reply.value.look, reply.value, undefined, full);
  if (pending) {
    recent.missed = ["The world could not recover news from the lost answer. Look again.", ...recent.missed ?? []];
  } else if (recoverNews && newsPosition === undefined) {
    recent.missed = ["This saved game has no news position. Some news from the lost answer may be missing.", ...recent.missed ?? []];
  } else if (stream?.reached && newsPosition !== undefined) {
    const history = list(stream.value.items);
    const observed = list(reply.value.items);
    const fresh = observed[0];
    const boundary = fresh && newsMark(fresh);
    const end = boundary ? history.findIndex(item => newsMark(item) === boundary) : -1;
    const page = end >= 0 ? history.slice(0, end) : history;
    const items = page.slice(page.findLastIndex(item => newsMark(item) === lastNews) + 1);
    const last = items.at(-1);
    // Leave events after the look for the next turn, even if the stream saw them.
    const next = stream.value.next;
    const throughLook = typeof next === "number" && Number.isSafeInteger(next)
      ? next - (history.length - page.length) : newsPosition + page.length;
    slot.update(thread => ({
      ...thread, newsPosition: throughLook + observed.length,
      lastNews: last && !fresh ? newsMark(last) : thread.lastNews,
    }));
    const earlier = shorten(readNews({ items }, slot.get().scene ?? undefined, known.names));
    Object.assign(recent, together(earlier, recent));
  }
  return problem ? { refused: { ...recent, ...problem } } : { recent };
}

/**
 * Lets the player in, or, when they are in already, says where they are and what went on. A guest the
 * world took out asks to come back as the same guest. The world says whether they may, and where.
 */
export async function enter(url: string, slot: Slot, signal?: AbortSignal): Promise<Json> {
  const { game, known: { names } } = slot.get();
  if (game) {
    const here = await arrive(url, slot, game, signal);
    if ("recent" in here) return clean(slot, { alreadyHere: true, ...here.recent, ...show(slot, true) }, names);
    const back = here.refused === AWAY ? await join(url, slot, game, signal) : here;
    if ("admitted" in back) {
      return clean(slot, { letBackIn: "The world had taken them out of the place, and has let them back in just now.", ...back.admitted }, names);
    }
    if (!slot.get().over) return clean(slot, back.refused, names);
  }
  const joined = await join(url, slot, null, signal);
  // The world let the old guest go, which it says only when asked.
  const anew = game ? { newGuest: "The world no longer knew them, so they came in as a new guest." } : {};
  return clean(slot, "refused" in joined ? joined.refused : { ...anew, ...joined.admitted }, names);
}

/** Everything about the place now. */
export const lookLive = (url: string, slot: Slot, signal?: AbortSignal) => read(url, slot, true, signal);

/** What went on, and the place now, for a message that asks nothing of the world. */
export const news = (url: string, slot: Slot, signal?: AbortSignal) => read(url, slot, false, signal);

async function read(url: string, slot: Slot, full: boolean, signal?: AbortSignal): Promise<Json> {
  if (slot.get().pendingAct) return resume(url, slot, full ? "look" : undefined, signal);
  const { game, known: { names } } = slot.get();
  if (!game) return NOT_IN;
  const now = await arrive(url, slot, game, signal, full);
  return clean(slot, "refused" in now ? now.refused : { ...now.recent, now: show(slot, full) }, names);
}

/**
 * Tells what went on since the last call, then does the wishes in order in the place as it is now. It
 * stops on an incomplete step. Towns also pause for speech. Then it says what was left undone.
 */
export async function actLive(url: string, slot: Slot, wishes: Wish[], signal?: AbortSignal, opens?: (found: Found) => void, radio?: KeepRadio): Promise<Json> {
  const { game, resultLost, recoverNews, scene: remembered, over, left: departed, known: { names } } = slot.get();
  if (!game) return NOT_IN;
  if (slot.get().pendingAct) return resume(url, slot, wishes, signal, opens, radio);
  if (resultLost) return LOOK_FIRST;
  const full = wishes.some(wish => /^look around$/i.test(wish.do.trim()));
  const first = remembered && !over && !departed && !full && wishes[0] ? listedAction(remembered, wishes[0].do) : null;
  const relevant = new Set(slot.get().recentThings);
  // In a shared place another guest may have taken something. A move shows only the destination.
  const checkFloor = remembered && first && "kind" in first && first.kind === "go"
    && departureItems(remembered, slot.get().known, relevant).size > 0;
  // Town actions such as wait have no event marker. A sequence needs a boundary
  // so speech during the first step can stop the next one.
  const checkSpeech = !game.gameId && (wishes.length > 1 ||
    (first && "kind" in first && first.kind === "wait" && remembered?.people.length));
  const direct = !recoverNews && first && "kind" in first && !checkFloor && !checkSpeech ? first : null;
  const now = direct ? { recent: { since: [] } } : await arrive(url, slot, game, signal, full);
  if ("refused" in now) return clean(slot, { ...now.refused, notDone: wishes.map((wish) => wish.do) }, names);
  const steps: Json[] = [];
  const left = [...wishes];
  const named = new Set<string>();
  // Whoever was here at some point in this call can still be named by an answer after they left.
  let met = names;
  // Why the place could not be read after the last step, when it could not.
  let lost: Json | undefined;
  while (left.length > 0) {
    const { scene, known } = slot.get();
    if (!scene) break;
    met = { ...met, ...known.names };
    const wish = left[0]!;
    const initial = steps.length === 0 ? direct : null;
    const call = initial ?? callFor(scene, wish.do, wish.about);
    // A request identifies what matters. Only the two world views decide where it stayed.
    const args = call && "args" in call ? call.args : {};
    const moving = (call && "kind" in call && call.kind === "go") || /^go\b/i.test(wish.do.trim());
    const words = moving ? "" : [wish.do, wish.about].join(" ");
    for (const { id, name } of scene.things) {
      const literal = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (args.thingId === id || args.target === id ||
          (words && new RegExp(`(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`, "iu").test(words))) {
        relevant.add(id);
        named.add(id);
      }
    }
    const way = call ? null : wayTo(scene, known, wish.do);
    if (way) {
      left.splice(0, 1, ...way.map((exit) => ({ do: `go ${exit}` })));
      if (way.length === 0) steps.push({ note: `The player is already there: ${scene.place}.` });
      continue;
    }
    // Even in the dark, the world can judge a direction the look did not show.
    const direction = !call && /^go\s+(up|down|(?:north|south)(?:east|west)?|east|west)$/i.exec(wish.do.trim())?.[1]?.toLowerCase();
    const step = await one(url, slot, game, wish, direction ? { kind: "go", args: { exit: direction } } : call, signal, opens, initial ? now.recent : undefined, radio);
    if (initial && (step.told === GONE || step.absent)) {
      return clean(slot, { ...(step.lost ?? step.told), notDone: wishes.map(wish => wish.do) }, met);
    }
    const after = slot.get().scene;
    if (after && step.told.place) {
      const stayed = leftBehind(scene, known, after, relevant);
      if (stayed) step.told.leftBehind = stayed;
    }
    steps.push(step.told);
    left.shift();
    lost = step.lost;
    if (step.stop) break;
    if (step.drop) left.unshift({ do: "drop " + step.drop });
  }
  const last = slot.get().scene;
  const recentThings = last ? [...last.things, ...(last.darkFloor ?? [])].filter(({ id }) => named.has(id)).map(({ id }) => id) : [];
  slot.update(thread => ({ ...thread, recentThings }));
  return clean(slot, {
    ...now.recent, steps, ...(left.length > 0 ? { notDone: left.map((wish) => wish.do) } : {}),
    ...(lost ? { now: lost } : slot.get().over ? {} : { now: show(slot, false) }),
  }, met);
}

// Take private help out before any story filtering, catch-up or later failure.
function takeHelp(slot: Slot, value: Json) {
  if (!isJson(value.outcome) || !("referral" in value.outcome)) return;
  const { referral, ...story } = value.outcome;
  value.outcome = story;
  if (!isJson(referral)) return;
  const words = [referral.text, referral.resource].filter(part => typeof part === "string" && part).join("\n\n");
  if (words) slot.help?.(words);
}

type Receipt = Pick<PendingAct, "key" | "retry" | "reason">;
function forgotten(value: Json): boolean {
  const invalid = (code: unknown) => code === "invalid-retry" || code === "unknown-retry";
  return invalid(value.error) || (isJson(value.outcome) && invalid(value.outcome.code));
}

function settlesTurn(value: Json): boolean {
  if (unknown(value) || forgotten(value)) return true;
  // Only these refusals are stored against the move key. A rejected call can leave the move running.
  if (failed(value)) return value.ok === false && (value.status === 400 || value.status === 422);
  return isJson(value.outcome) && Boolean(text(value.outcome.status));
}

type Sent = { value: Json } | { pending: true; repeated: boolean; waiting?: Receipt };

/** A pending follow-up and a transport retry share the first two attempts. Later messages ask once. */
async function send(slot: Slot, url: string, token: string, action: Json, signal?: AbortSignal, tool: "play_act" | "play_undo" = "play_act", radio?: KeepRadio): Promise<Sent> {
  let waiting: Receipt | undefined = tool === "play_act" ? slot.get().pendingAct : undefined;
  const key = waiting?.key ?? randomUUID();
  let request: Json = waiting ? { retry: waiting.retry } : { key, ...(tool === "play_act" ? { action } : action) };
  const attempts = { remaining: waiting ? 1 : 2 };
  while (attempts.remaining && !signal?.aborted) {
    const reply = await callGuest(url, tool, { token, ...request }, signal, attempts);
    if (!reply.reached) break;
    takeHelp(slot, reply.value);
    const outcome = reply.value.outcome;
    if (!failed(reply.value) && isJson(outcome) && outcome.status === "pending") {
      const retry = text(outcome.retry) || waiting?.retry;
      if (tool === "play_act" && retry) {
        const reason = text(outcome.reason) || waiting?.reason || "";
        waiting = { key, retry, reason: reason.replaceAll(retry, "[hidden]") };
        request = { retry };
      }
    } else {
      if (waiting && !settlesTurn(reply.value)) break;
      radio?.(successful(reply.value) ? { key, action } : undefined);
      return { value: reply.value };
    }
  }
  radio?.();
  return { pending: true, repeated: attempts.remaining === 0, ...(waiting && { waiting }) };
}

/** One action: what it brought, whether to stop there, and in `lost` why the place could not be read after it. */
async function one(url: string, slot: Slot, game: Game, wish: Wish, call: ReturnType<typeof callFor>, signal?: AbortSignal, opens?: (found: Found) => void, catchUp?: Recent, radio?: KeepRadio): Promise<{ absent?: boolean; drop?: string | undefined; told: Json; stop: boolean; lost?: Json | undefined }> {
  const { scene, known: { names } } = slot.get();
  if (!call) {
    const seen = lookAt(scene!, wish.do);
    if (seen) return { told: { did: wish.do, ...seen }, stop: false };
    call = freeAttempt(scene!, wish.do);
  }
  if ("unmatched" in call) return { told: { unmatched: wish.do, at: scene!.place }, stop: true };
  if ("notInSight" in call) {
    return { told: { tried: wish.do, notInSight: call.notInSight, note: "They are not in sight here now, so this was not said to them." }, stop: true };
  }
  if ("unclear" in call) return { told: { unmatched: wish.do, note: "Ask which choice the player means before acting." }, stop: true };
  if ("wordless" in call) return { told: { unmatched: wish.do, note: "It needs the player's words. Ask what they want to say." }, stop: true };
  const sent = await send(slot, url, game.token, { kind: call.kind, ...call.args }, signal, "play_act", radio);
  if ("pending" in sent) {
    if (sent.waiting) {
      const pendingAct = { ...sent.waiting, wish, call, checkedIn: slot.turn };
      slot.update(thread => ({ ...thread, pendingAct }));
      return { told: underway(pendingAct), stop: true };
    }
    slot.update(({ showing, ...thread }) => ({
      ...thread, resultLost: true, scene: null, recoverNews: thread.recoverNews || Boolean(catchUp),
      showing: showing && { ...showing, turn: { ...showing.turn, lostAnswer: true } },
    }));
    return { told: refuse("result-lost", `The world did not answer, so "${wish.do}" may or may not have happened. Look before acting again.`), stop: true };
  }
  const { value } = sent;
  if (slot.get().pendingAct) slot.update(thread => ({ ...thread, pendingAct: undefined }));
  if (forgotten(value)) {
    slot.update(thread => ({ ...thread, resultLost: true, scene: null, recoverNews: true }));
    return { told: refuse("result-lost", `The world no longer knows the turn, so "${wish.do}" may or may not have happened. Look before acting again.`), stop: true };
  }
  if (unknown(value)) {
    slot.update((thread) => ({ ...thread, pendingAct: undefined, over: true }));
    return { told: GONE, stop: true };
  }
  if (failed(value) || !isJson(value.outcome)) {
    // Between the look and this, the world can have taken the player out.
    if (value.error === "not-joined") {
      slot.update((thread) => ({ ...thread, scene: null, known: { ...thread.known, found: undefined } }));
      return { absent: true, told: { tried: wish.do, refused: "They were no longer in the place, so it was not done." }, stop: true, lost: AWAY };
    }
    // Whoever or whatever it was about can have gone too.
    const left = value.error === "unknown-id";
    const reason = left ? "What this was about is no longer in sight, so it was not done." : text(value.reason) || "The world would not take this just now.";
    if (catchUp) slot.update(thread => ({ ...thread, scene: null }));
    const after = left || catchUp ? await arrive(url, slot, game, signal) : null;
    if (catchUp && after && "recent" in after) {
      const refreshed = slot.get().scene;
      if (refreshed) rememberFloor(scene!, refreshed);
      Object.assign(catchUp, after.recent);
    }
    return { told: { tried: wish.do, refused: reason, ...(!catchUp && after && "recent" in after ? meanwhile(after.recent) : {}) }, stop: true, lost: after && "refused" in after ? after.refused : undefined };
  }
  const { outcome } = value;
  const found = list(outcome.found).filter(item => text(item.name).trim());
  const pickup = call.kind === "carry" && call.args.act === "pickup" && outcome.status === "committed";
  if (found.length || pickup) {
    const placeId = text(outcome.placeId) || scene?.placeId || scene?.place || "";
    slot.update(thread => {
      const { known } = thread;
      const items = {
        ...(known.found?.placeId === placeId ? known.found.items : {}),
        ...Object.fromEntries(found.filter(item => text(item.id)).map(item => [text(item.id), text(item.name)])),
      };
      if (pickup) {
        const target = text(call.args.thingId);
        const id = Object.hasOwn(items, target) ? target : Object.keys(items).find(key => items[key] === target);
        if (id) delete items[id];
      }
      return { ...thread, known: { ...known, found: { placeId, items } } };
    });
  }
  const brought = call.kind === "bring" && outcome.status === "committed";
  if (brought) slot.update(thread => ({
    ...thread,
    known: { ...thread.known, names: { ...thread.known.names, [text(outcome.thingId)]: wish.do.replace(/^(leave|take out) | here$/gi, "") } },
    files: thread.files && { ...thread.files,
      ready: thread.files.ready.filter(({ item }) => item !== call.args.item),
      brought: [...thread.files.brought, text(call.args.item)],
    },
  }));
  const media = isJson(value.media) ? value.media : null;
  const medium = media?.kind === "picture" ? "photograph" : media?.kind === "voice" ? "recording" : null;
  if (medium && outcome.status === "committed" && typeof outcome.eventId === "string") {
    opens?.({ event: outcome.eventId, medium, words: text(media?.words) });
  }
  let recent: Recent = { since: [] };
  let lost: Json | undefined;
  const refused = !successful(value);
  if (isJson(value.look)) {
    const exit = game.gameId && call.kind === "go" ? text(call.args.exit) : undefined;
    const first = catchUp && { catchUp, boundary: actionBoundary(list(value.items), outcome, exit) };
    ({ recent, problem: lost } = takeIn(slot, value.look, value, outcome, true, first));
  } else if (catchUp) {
    Object.assign(catchUp, shorten(readTold(readNews(value, scene!, names), outcome)));
  }
  if (!isJson(value.look) || (catchUp && refused)) {
    // A refusal may leave news unread even when it includes a view.
    slot.update((thread) => ({ ...thread, scene: null }));
    const after = await arrive(url, slot, game, signal);
    if ("refused" in after) lost = after.refused;
    else if (catchUp) {
      Object.assign(catchUp, together(catchUp, after.recent));
      lost = undefined;
    } else recent = after.recent;
  }
  const after = slot.get().scene;
  // A separate look after an action may have had no previous scene in the slot.
  const dropped = outcome.status === "committed" && call.kind === "carry" && call.args.act === "drop";
  if (after && scene) rememberFloor(scene, after, {
    dropped: dropped ? call.args.thingId : undefined,
    extinguished: outcome.status === "committed" && call.kind === "extinguish",
    found,
  });
  const went = outcome.status === "committed" && after && (call.kind === "go" || scene?.placeId !== after.placeId);
  const arrived = went ? show(slot, false) : {};
  const reply = isJson(outcome.reply) ? outcome.reply : null;
  const speaker = reply && isJson(reply.speaker) ? reply.speaker : {};
  const echo = ["say", "whisper", "talk", "emote"].includes(call.kind) && typeof call.args.text === "string"
    && text(outcome.text).endsWith(`: ${call.args.text}`);
  const told: Json = {
    ...(media && text(media.words) ? { shown: text(media.words) } : {}),
    [refused ? "tried" : "did"]: wish.do,
    ...(refused ? refusal(outcome) : {}),
    ...(outcome.status === "waiting" ? { waiting: true } : {}),
    ...(found.length ? { found: found.map(item => text(item.name)) } : {}),
    ...(typeof outcome.saved === "boolean" ? { saved: outcome.saved } : {}),
    ...(!refused && text(outcome.reason) && (call.kind !== "talk" || reply) ? { reason: text(outcome.reason) } : {}),
    ...(typeof outcome.text === "string" && (game.gameId || isJson(outcome.ruling) || !echo) ? { told: outcome.text } : {}),
    ...(reply ? { said: [{ who: names[text(speaker.id)] ?? text(speaker.name), words: text(reply.text) }] } : {}),
    ...(call.kind === "talk" && !refused && !reply ? { noAnswer: text(outcome.reason) || "They did not answer." } : {}),
    // What became of what the player asked a resident to do.
    ...(isJson(outcome.act) ? { askedOfThem: { status: outcome.act.status, reason: outcome.act.reason } } : {}),
    ...meanwhile(recent),
    ...(went ? { place: arrived.place, description: arrived.description, here: arrived.here, people: arrived.people, carrying: arrived.carrying ?? [] } : {}),
  };
  const leaving = brought && /^leave /i.test(wish.do);
  const drop = leaving ? slot.get().known.names[text(outcome.thingId)] : undefined;
  if (leaving && !drop) told.note = "It came into the world, but could not be put down here.";
  return { told, drop, lost, stop: Boolean(media) || refused || (!game.gameId && (Boolean(reply) || recent.since.some(spoken))) || !slot.get().scene };
}

function underway({ wish, reason }: PendingAct): Json {
  return {
    pending: wish.do,
    ...(reason && { reason }),
    note: "Tell the player this is still under way and give the reason if present. Wait for their next message before acting again.",
  };
}

/** A later message can collect the earlier result, never submit its action again. */
export async function resume(url: string, slot: Slot, request?: "look" | Wish[], signal?: AbortSignal, opens?: (found: Found) => void, radio?: KeepRadio): Promise<Json> {
  const { game, pendingAct, known: { names }, scene } = slot.get();
  if (!game || !pendingAct) return NOT_IN;
  const { wish, call, checkedIn } = pendingAct;
  const wishes = Array.isArray(request) ? request : [];
  const left = wishes.map(item => item.do);
  const recent: Recent = { since: [] };
  const steps: Json[] = [];
  let lost: Json | undefined;
  if (slot.turn === undefined || checkedIn !== slot.turn) {
    const step = await one(url, slot, game, wish, call, signal, opens, scene ? recent : undefined, radio);
    steps.push(step.told);
    lost = step.lost;
    // Finish the original request to leave a file here, without starting any new wishes.
    const arrived = slot.get().scene;
    if (step.drop && !step.stop && arrived) {
      const drop = { do: "drop " + step.drop };
      const result = await one(url, slot, game, drop, callFor(arrived, drop.do), signal, opens, undefined, radio);
      steps.push(result.told);
      lost = result.lost;
    }
  } else {
    steps.push(underway(pendingAct));
  }
  const full = request === "look" || Boolean(left[0] && (!scene || lookAt(scene, left[0])));
  if (slot.get().resultLost || (full && slot.get().pendingAct)) {
    const now = await arrive(url, slot, game, signal, full);
    if ("refused" in now) lost = now.refused;
    else Object.assign(recent, now.recent);
  }
  const after = slot.get().scene;
  while (!lost && after && left[0]) {
    const seen = lookAt(after, left[0]);
    if (!seen) break;
    steps.push({ did: left.shift(), ...seen });
  }
  return clean(slot, {
    ...recent, steps, ...(left.length && { notDone: left }),
    ...(!slot.get().pendingAct && { note: "Tell the player first what came of their earlier request." }),
    ...(slot.get().over ? {} : { now: lost ?? show(slot, full) }),
  }, names);
}

/** What went on while the player acted, which is as fresh as the act itself. */
const meanwhile = ({ since, ...rest }: Recent): Json => (since.length > 0 ? { meanwhile: since, ...rest } : { ...rest });

/** The news without a resident's answer, which the outcome already gives. */
function readTold({ news: items, missed }: { news: News[]; missed: string[] }, { reply }: Json): { news: News[]; missed: string[] } {
  if (!isJson(reply)) return { news: items, missed };
  const at = items.findLastIndex((item) => "words" in item && item.words === reply.text);
  return { news: items.filter((_, index) => index !== at), missed };
}

function refusal({ code, reason }: Json): Json {
  if (NO_RULE.has(text(code))) return { impossible: "This is more than can be done here now." };
  return { refused: text(reason) || "It could not be done." };
}

async function startPrivate(url: string, slot: Slot, signal?: AbortSignal) {
  const { game, over, pendingStart } = slot.get();
  // A confirmed replacement is a new request, even if an earlier replacement lost its answer.
  if (pendingStart && (!game || over)) {
    const retry = await callGuest(url, "play_start", { entry: "invited", ...pendingStart }, signal);
    if (!retry.reached || !failed(retry.value)) return retry;
  }
  if (pendingStart) slot.update(thread => ({ ...thread, pendingStart: undefined }));

  const key = randomUUID();
  const first = await callGuest(url, "play_start", { entry: "invited", key }, signal);
  if (!first.reached || first.value.error !== "token-needed") return first;
  const token = text(first.value.token);
  if (!token) return first;

  const start = { key, token };
  const next = { ...slot.get(), pendingStart: start };
  await slot.checkpoint?.(next);
  slot.update(() => next);
  const reply = await callGuest(url, "play_start", { entry: "invited", ...start }, signal);
  if (reply.reached && failed(reply.value)) slot.update(thread => ({ ...thread, pendingStart: undefined }));
  return reply;
}

/** Admission stands even when the first observation fails and the reply reports an error. */
export async function begin(url: string, slot: Slot, turn: number, steered: boolean, called?: string, invitation?: string, signal?: AbortSignal): Promise<{ admitted: boolean; reply: Json }> {
  // A replacement is confirmed only for the same request in this sender's next turn.
  const { game, over, askedInTurn, replacement } = slot.get();
  const target = invitation ? createHash("sha256").update(invitation).digest("hex") : "start";
  if (game && !over && (steered || askedInTurn !== turn - 1 || replacement !== target)) {
    slot.update(thread => ({ ...thread, askedInTurn: turn, replacement: target }));
    const reply = refuse("confirm-first", "This replaces their place in the current world. Ask if they are sure. Repeat only if their very next message says yes.");
    return { admitted: false, reply };
  }
  const reply = invitation
    ? await callGuest(url, "play_join", { invitation }, signal)
    : await startPrivate(url, slot, signal);
  if (!reply.reached) {
    const opening = refuse("game-opening", "Tell the player their game may still be opening and they can write again in a moment.");
    return { admitted: false, reply: invitation ? UNREACHABLE : opening };
  }
  const value = reply.value;
  const gameId = isJson(value.world) ? text(value.world.worldId) : "";
  const token = text(value.token);
  if (failed(value) || !token || !gameId || !isJson(value.look)) {
    const reply = refuse(invitation ? "invitation-refused" : "world-refused", invitation ? "That invitation could not be used. Ask for a fresh invitation." : "The world would not let them in.");
    return { admitted: false, reply };
  }
  const guestId = text(value.personaId) || null;
  slot.update(() => ({ ...fresh(slot), called: called ?? null, game: { gameId, token, guestId, narrator: value.narrator } }));
  return { admitted: true, reply: clean(slot, welcome(slot, value.look, value), {}) };
}

const questions = { recap: "play_recap", games: "play_games", hint: "play_hint", why: "play_why" } as const;

/** Only this guest's current question may be answered. Never accept an undo id from the model. */
export async function ask(url: string, slot: Slot, tool: string, args: Json, signal?: AbortSignal): Promise<Json> {
  if (tool === "look") return lookLive(url, slot, signal);
  const { game, known: { names }, undoId } = slot.get();
  if (!game) return NOT_IN;
  if (tool === "return") {
    const back = await join(url, slot, game, signal);
    return clean(slot, "refused" in back ? back.refused : back.admitted, names);
  }
  const before = await news(url, slot, signal);
  if (before.error) return before;
  const { token } = game;
  if (tool === "undo") {
    const answering = args.answer === "agree" || args.answer === "decline";
    if (answering && (!undoId || undoId !== slot.get().undoId)) {
      return { ...before, ...refuse("question-changed", "Ask about the current question before answering.") };
    }
    const sent = await send(slot, url, token, answering ? { answer: args.answer, undoId } : {}, signal, "play_undo");
    if ("pending" in sent) {
      slot.update(thread => ({ ...thread, resultLost: true, scene: null }));
      if (!sent.repeated) return { ...before, ...LOOK_FIRST };
      return { ...before, ...refuse("result-lost", "The world did not answer, so the undo may or may not have happened. Look before acting again.") };
    }
    const { value } = sent;
    if (failed(value)) return { ...before, ...refuse("undo-refused", text(value.reason)) };
    const after = isJson(value.look) ? takeIn(slot, value.look, value) : null;
    const { undo, ...observed } = before;
    return clean(slot, { ...observed, outcome: value.outcome, ...(after ? { ...meanwhile(after.recent), now: after.problem ?? show(slot, true) } : {}) }, names);
  }
  const reply = tool === "leave" ? await callGuest(url, "play_leave", { token }, signal)
    : Object.hasOwn(questions, tool) ? await callGuest(url, questions[tool as keyof typeof questions], {
        token, ...(tool === "hint" ? { level: args.level } : {}), ...(tool === "why" && args.thing ? { thing: args.thing } : {}),
      }, signal) : null;
  if (!reply?.reached) return { ...before, ...UNREACHABLE };
  const value = reply.value;
  takeHelp(slot, value);
  if (tool === "leave" && isJson(value.outcome) && value.outcome.status === "committed") {
    slot.update(thread => ({ ...thread, left: true, scene: null, known: { ...thread.known, found: undefined }, undoId: undefined }));
  }
  const { may, time, ...result } = value;
  return clean(slot, { ...before, ...result }, names);
}
