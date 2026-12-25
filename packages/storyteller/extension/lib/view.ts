/**
 * What the model is told about the world: its answers in names, with nothing in them that a player
 * must not see. The model names things back and `actionFor` finds the world's own action.
 */

import type { Ready } from "./files.ts";
import { isJson, type Json } from "./world.ts";

/** The place the player is in now, as the world's last look gave it. Ids stay here. */
export interface Scene {
  place: string;
  description: string;
  light: string;
  exits: { name: string; to: string | null }[];
  things: { id: string; name: string; looks: string; carried: boolean; lit: boolean }[];
  people: { id: string; name: string }[];
  /** What the player can do now, by the words the model uses. */
  actions: Record<string, Json>;
}

/** What this thread has learned. It outlives the conversation the model can still see. */
export interface Known {
  /** Where each exit led, by place and exit name. */
  ways: Record<string, Record<string, string>>;
  /** The names given to ids, so that two things of one name stay apart. */
  names: Record<string, string>;
  /** What people said, oldest first. */
  heard: { who: string; words: string; place: string }[];
  /** News the world has given on a move, so that only fresh news interrupts a walk. */
  told: string[];
  /** Places the model has been told about in full. */
  described: string[];
}

export const newKnown = (): Known => ({ ways: {}, names: {}, heard: [], told: [], described: [] });

export const text = (value: unknown) => (typeof value === "string" ? value : "");
export const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : []);
export const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
export const same = (a: string, b: string) => plain(a) === plain(b);
/** Names are compared without case, spare spaces or a leading "the". */
const plain = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ").replace(/\bthe /g, "");

/** The start of the world's id for each photo or recording a player brought. */
const BROUGHT = "brought.";

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const parts = (looks: string) => [...sentences.segment(looks)].map(({ segment }) => segment.trim());

/**
 * Gives each thing one name of its own. Things of one name are told apart by what only their own
 * description says, such as "box (Red tape)", and by a number when that says nothing.
 */
export function nameAll(entries: Json[], names: Record<string, string>): Record<string, string> {
  const next = { ...names };
  for (const { id, name, description } of entries) {
    if (typeof id !== "string" || typeof name !== "string") continue;
    const alike = entries.filter((entry) => entry.id !== id && same(text(entry.name), name));
    if (next[id] && plain(next[id]).startsWith(plain(name)) && !(alike.length > 0 && same(next[id], name))) continue;
    const taken = new Set(Object.entries(next).filter(([other]) => other !== id).map(([, used]) => plain(used)));
    const own = parts(text(description)).filter((part) => !alike.some((entry) => parts(text(entry.description)).includes(part)));
    const choices = [...(alike.length > 0 ? [] : [name]), ...(own[0] ? [`${name} (${own[0].replace(/[.!?]$/, "")})`] : [])];
    let free = choices.find((choice) => !taken.has(plain(choice)));
    for (let n = 1; !free; n++) if (!taken.has(plain(`${name} ${n}`))) free = `${name} ${n}`;
    next[id] = free;
  }
  return next;
}

const VERBS: Record<string, string> = { pickup: "take", take: "take", drop: "drop", deposit: "deposit", recall: "recall", light: "light", extinguish: "put out", "put-out": "put out", move: "go" };
// Reads of the player's own state. The view already holds them.
const READS = new Set(["status", "inventory", "examine"]);

function words(action: Json, name: (id: unknown) => string): string | null {
  const kind = text(action.kind);
  if (READS.has(kind)) return null;
  switch (kind) {
    case "move": return `go ${text(action.exit)}`;
    case "talk": return `talk to ${name(action.characterId)}`;
    case "give": return `give ${name(action.objectId)} to ${name(action.characterId)}`;
    case "put": return `put ${name(action.objectId)} in ${name(action.containerId)}`;
    case "refill": return `refill ${name(action.target)} at ${text(action.from)}`;
    case "bring": return "take out something of their own";
    case "play": if (action.objectId) return `view or play ${name(action.objectId)}`; break;
    case "use": return `use ${name(action.toolId)} on ${name(action.targetId)}${action.use === "open" ? "" : ` to ${text(action.use)}`}`;
  }
  const target = action.objectId ?? action.target ?? action.characterId;
  return target ? `${VERBS[kind] ?? kind} ${name(target)}` : (VERBS[kind] ?? kind);
}

/** Reads a `look` into a scene, and learns names from it. `ready` is what the player sent that can come into the world. */
export function readScene(look: Json, known: Known, self: string | null, ready: readonly Ready[] = []): { scene: Scene; known: Known } {
  const answer = isJson(look.answer) ? look.answer : look;
  const place = isJson(look.place) ? look.place : {};
  const people = list(look.people).filter(({ id }) => id !== self);
  const things = list(look.things).filter(({ id }) => !people.some((person) => person.id === id));
  const names = nameAll([...things, ...people], known.names);
  const name = (id: unknown) => names[text(id)] ?? text(id);
  const here = text(place.name);
  const actions: Record<string, Json> = {};
  for (const action of list(look.actions)) { const label = words(action, name); if (label) actions[label] = action; }
  // The world doesn't list these, since only the player knows of them yet.
  for (const { item, called } of ready) {
    actions[`leave ${called} here`] = { kind: "bring", item, leave: true };
    actions[`take out ${called}`] = { kind: "bring", item };
  }
  const seen = isJson(answer.look) ? list(answer.look.exits).map((exit) => text(exit.name)) : [];
  const exits = [...new Set([...list(look.exits).map((exit) => text(exit.name)), ...seen])].map((exit) => ({
    name: exit, to: known.ways[here]?.[exit] ?? null }));
  return {
    known: { ...known, names },
    scene: {
      place: here, description: text(place.description), light: text(answer.light), exits, actions,
      things: things.map((thing) => ({ id: text(thing.id), name: name(thing.id), looks: text(thing.description), carried: thing.carried === true,
        lit: thing.lit === true })),
      people: people.map((person) => ({ id: text(person.id), name: name(person.id) })),
    },
  };
}

/**
 * The world's action for the model's words, or what to say when there is none. Doors that are shut
 * and things that won't move can still be tried, since the world's refusal is often the clue.
 */
export function actionFor(scene: Scene, wanted: string, about?: string): Json | null {
  const [, how, words] = /^\s*(say|try)\s*:\s*(.+)$/is.exec(wanted) ?? [];
  if (how && words) {
    if (how.toLowerCase() === "say") return { kind: "say", text: words };
    // Trying something the world has a rule for is doing it. As free words the world would refuse it.
    return actionFor(scene, words, about) ?? { kind: "attempt", text: words };
  }
  const choices: Record<string, Json> = {
    ...Object.fromEntries(scene.exits.map(({ name }) => [`go ${name}`, { kind: "move", exit: name }])),
    ...Object.fromEntries(scene.things.filter(({ carried }) => !carried).map(({ id, name }) => [`take ${name}`, { kind: "pickup", objectId: id }])),
    ...scene.actions,
    // All there is to a photo or recording a player left is what it shows or says.
    ...Object.fromEntries(scene.things.flatMap(({ id, name }) => {
      const play = Object.values(scene.actions).find((action) => action.kind === "play" && action.objectId === id);
      const verbs = ["view", "play", "look at", "listen to", ...(id.startsWith(BROUGHT) ? ["examine"] : [])];
      return play ? verbs.map((verb) => [`${verb} ${name}`, play]) : [];
    })),
  };
  for (const wish of [wanted, `${wanted} ${about ?? ""}`]) {
    for (const [label, action] of Object.entries(choices)) {
      if (same(label, wish)) return action.kind === "talk" && about ? { ...action, topic: about } : action;
    }
  }
  return null;
}

/**
 * Looking needs no turn and no call: the last look holds how everything is. Someone the world gives no
 * conversation can still be met, since what they say then stands in how they are described.
 */
export function lookAt(scene: Scene, wanted: string): Json | null {
  if (same(wanted, "look around")) return { place: scene.place, description: scene.description, here: scene.things.filter(({ carried }) => !carried).map(({ name }) => name), people: scene.people.map(({ name }) => name) };
  const thing = scene.things.find(({ name }) => same(`examine ${name}`, wanted) || same(`talk to ${name}`, wanted));
  // Scenery the player picks out, such as a door in the description, has no more to it than the place's own words.
  if (!thing) return /^examine\s+\S/i.test(wanted.trim()) ? { note: "This is what can be seen. Whether there is more to find is not known.", description: scene.description } : null;
  return { looks: thing.looks, ...(same(`talk to ${thing.name}`, wanted) ? { note: "They can't be asked. If their words here answer the player, say those again. Otherwise they didn't tell." } : {}) };
}

/** The exits to take to a place the player has been, or null when no way is known. */
export function wayTo(scene: Scene, { ways }: Known, wanted: string): string[] | null {
  const is = (place: string) => ["go to", "go", "go back to"].some((verb) => same(`${verb} ${place}`, wanted));
  const seen: { place: string; exits: string[] }[] = [{ place: scene.place, exits: [] }];
  for (const { place, exits } of seen) {
    if (is(place)) return exits;
    for (const [exit, to] of Object.entries(ways[place] ?? {})) {
      if (!seen.some((other) => other.place === to)) seen.push({ place: to, exits: [...exits, exit] });
    }
  }
  return null;
}

/** Open to the player nearly everywhere, so worth doing when asked and seldom worth suggesting. */
const ALWAYS = new Set(["listen", "touch", "wait"]);

export const drop = (value: Json): Json => Object.fromEntries(Object.entries(value).filter(([, item]) =>
  item !== undefined && item !== null && item !== "" && !(Array.isArray(item) && item.length === 0)));

/** The place as the model sees it. A place it already knows comes without its description. */
export function showScene(scene: Scene, known: Known, full: boolean): Json {
  const isNew = full || !known.described.includes(scene.place);
  const thing = ({ name, looks, lit }: Scene["things"][number]) => `${name}${lit ? " (lit)" : ""}${isNew && looks ? `: ${looks}` : ""}`;
  const way = ({ name, to }: Scene["exits"][number]) => (to ? `${name} (to ${to})` : name);
  const carried = scene.things.filter((item) => item.carried);
  return drop({
    // The world names every unlit place "Darkness", which reads like somewhere to go.
    place: scene.light === "dark" ? "a place too dark to see" : scene.place,
    description: isNew && scene.light !== "dark" ? scene.description : undefined,
    beenHereBefore: isNew || scene.light === "dark" ? undefined : true,
    light: scene.light === "lantern" ? "dark, but a burning light shows it" : undefined,
    exits: scene.exits.map(way),
    here: scene.things.filter((item) => !item.carried).map(thing),
    people: scene.people.map(({ name }) => name),
    carrying: carried.length > 0 ? carried.map(thing) : "nothing",
    canDo: Object.keys(scene.actions).filter((label) => !ALWAYS.has(label)),
    alwaysThere: Object.keys(scene.actions).filter((label) => ALWAYS.has(label)),
  });
}

// Refusals about how the engine is set up, not about the world. Its words for them mean nothing to a player.
export const NO_RULE = new Set(["referee-off", "referee-unavailable", "referee-budget", "no-effect"]);

const burning = (answer: Json) => list(answer.inventory).some((item) => item.lit === true);

/** What an answer says happened, without the place. */
export function showAnswer(answer: Json, action: Json): Json {
  const refusal = isJson(answer.refusal) ? answer.refusal : null;
  const noRule = refusal !== null && NO_RULE.has(text(refusal.code));
  const look = isJson(answer.look) ? answer.look : {};
  const said = list(answer.speech).map((line) => ({ who: isJson(line.speaker) ? text(line.speaker.name) : "", words: text(line.text) }));
  // Some worlds repeat the new place's description among the sounds.
  const told = [...texts(answer.sounds).filter((sound) => sound !== look.description), ...list(answer.changes).map((change) => text(change.text)),
    // What people did where the player could see it, and why they would not say more.
    ...texts(answer.explanations)];
  // Listening or feeling around and finding nothing is an answer too, and the world gives it no words.
  const quiet = !refusal && (action.kind === "listen" || action.kind === "touch") && told.length === 0 && list(answer.found).length === 0;
  const over = typeof answer.outcome === "string" && answer.outcome !== "playing";
  return drop({
    refused: refusal && !noRule ? text(refusal.reason) : undefined,
    impossible: noRule ? "This is more than this small world can do." : undefined,
    nothingNew: quiet ? true : undefined,
    said,
    told,
    found: list(answer.found).map(({ name }) => text(name)),
    ruling: isJson(answer.ruling) ? text(answer.ruling.reason) : undefined,
    shown: isJson(answer.media) ? drop({ what: text(answer.media.medium), words: text(answer.media.words) }) : undefined,
    message: text(answer.message),
    lightLeft: isJson(answer.lightLeft) && burning(answer) ? `${answer.lightLeft.left} of ${answer.lightLeft.capacity}` : undefined,
    score: answer.maximumScore === undefined && !answer.score ? undefined : answer.maximumScore === undefined ? `${answer.score}` : `${answer.score} of ${answer.maximumScore}`,
    rank: answer.rank,
    gameOver: over ? text(answer.outcome) : undefined,
  });
}

/** Remembers what people said and where the last exit led. */
export function learn(known: Known, answer: Json, action: Json, before: Scene | null, after: Scene, news: string[]): Known {
  const heard = [...known.heard];
  for (const line of list(answer.speech)) {
    const entry = { who: isJson(line.speaker) ? text(line.speaker.name) : "", words: text(line.text), place: after.place };
    if (!heard.some((old) => old.who === entry.who && old.words === entry.words)) heard.push(entry);
  }
  // The world calls every unlit place the same thing, so a way into the dark is not learned.
  const moved = action.kind === "move" && before && !isJson(answer.refusal) && before.light !== "dark" && after.light !== "dark";
  const ways = moved ? { ...known.ways, [before.place]: { ...known.ways[before.place], [text(action.exit)]: after.place } } : known.ways;
  return { ...known, heard, ways, told: [...new Set([...known.told, ...news])] };
}

/** One thing the player saw or heard of someone else, in a line, or null when the world gives it no words. */
export function showPerception(perception: unknown): string | null {
  if (!isJson(perception)) return null;
  const who = isJson(perception.person) ? text(perception.person.name) : isJson(perception.speaker) ? text(perception.speaker.name) : "";
  switch (perception.kind) {
    case "speech": return `${who} ${perception.private === true ? "whispered to the player" : "said"}: "${text(perception.text)}"`;
    case "arrived": return `${who} arrived.`;
    case "left": return `${who} left.`;
    case "media": return `${text(perception.text)}${text(perception.words) ? ` What it holds, in words: "${text(perception.words)}"` : ""}`;
  }
  return text(perception.text) || null;
}

/** The whole game so far in a few lines, from the world's own journal of what this player did and perceived. */
export function showRecap(recap: Json, known: Known): Json {
  const name = (id: unknown) => known.names[text(id)] ?? text(id);
  const steps = list(recap.answers).map((entry) => {
    if (entry.kind === "perception") return entry.cause === entry.position ? showPerception(entry.perception) : null;
    if (entry.kind !== "action" || !isJson(entry.action)) return text(entry.text) || null;
    const did = words(entry.action as Json, name) ?? "";
    return (entry.action as Json).kind === "move" ? `${did}, to ${text(entry.place)}` : did;
  }).filter((line) => line !== null);
  return drop({
    place: isJson(recap.place) ? recap.place.name : undefined,
    carrying: list(recap.carried).length > 0 ? list(recap.carried).map(({ id, name: called }) => known.names[text(id)] ?? text(called)) : "nothing",
    score: recap.maximumScore === undefined ? recap.score : `${recap.score} of ${recap.maximumScore}`,
    placesKnown: [...new Set(Object.entries(known.ways).flatMap(([from, ways]) => [from, ...Object.values(ways)]))],
    goal: recap.goal,
    heard: known.heard.map(({ who, words: said, place }) => `${who}, at ${place}: "${said}"`),
    steps,
  });
}
