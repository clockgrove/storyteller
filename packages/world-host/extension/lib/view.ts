/**
 * What the model is told about the world: its answers in names, with nothing in them that a player
 * must not see. The model names things back and `actionFor` finds the world's own action.
 */

import { isJson, type Json } from "./world.ts";

/** The place the player is in now, as the world's last look gave it. Ids stay here. */
export interface Scene {
  place: string;
  description: string;
  light: string;
  exits: { name: string; to: string | null; open: boolean }[];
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
  /** Whether each light burns, as far as the player's own actions tell. */
  lit: Record<string, boolean>;
  /** What people said, oldest first. */
  heard: { who: string; words: string; place: string }[];
  /** News the world has given on a move, so that only fresh news interrupts a walk. */
  told: string[];
  /** Places the model has been told about in full. */
  described: string[];
}

export const newKnown = (): Known => ({ ways: {}, names: {}, lit: {}, heard: [], told: [], described: [] });

const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : []);
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
const same = (a: string, b: string) => plain(a) === plain(b);
/** Names are compared without case, spare spaces or a leading "the". */
const plain = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ").replace(/\bthe /g, "");

/** Gives each thing one name of its own: a second "box" becomes "box 2", and the first "box 1". */
function nameAll(entries: Json[], names: Record<string, string>): Record<string, string> {
  const next = { ...names };
  for (const { id, name } of entries) {
    if (typeof id !== "string" || typeof name !== "string") continue;
    const taken = new Set(Object.entries(next).filter(([other]) => other !== id).map(([, used]) => plain(used)));
    const alike = entries.filter((entry) => entry.id !== id && same(text(entry.name), name)).length > 0;
    if (next[id] && plain(next[id]).startsWith(plain(name)) && !(alike && same(next[id], name))) continue;
    if (!alike && !taken.has(plain(name))) next[id] = name;
    // "key" met alone keeps its name, and a later one is "key 2". Two met together are "key 1" and "key 2".
    else for (let n = taken.has(plain(name)) ? 2 : 1; ; n++) if (!taken.has(plain(`${name} ${n}`))) { next[id] = `${name} ${n}`; break; }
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
    case "use": {
      // The engine calls refilling a light "open" with the light as both tool and target.
      if (action.toolId === action.targetId) return `refill ${name(action.toolId)}`;
      return `use ${name(action.toolId)} on ${name(action.targetId)}${action.use === "open" ? "" : ` to ${text(action.use)}`}`;
    }
  }
  const target = action.objectId ?? action.target ?? action.characterId;
  return target ? `${VERBS[kind] ?? kind} ${name(target)}` : (VERBS[kind] ?? kind);
}

/** Reads a `look` into a scene, and learns names from it. */
export function readScene(look: Json, known: Known, self: string | null): { scene: Scene; known: Known } {
  const answer = isJson(look.answer) ? look.answer : look;
  const place = isJson(look.place) ? look.place : {};
  const people = list(look.people).filter(({ id }) => id !== self);
  const things = list(look.things).filter(({ id }) => !people.some((person) => person.id === id));
  const names = nameAll([...things, ...people], known.names);
  const name = (id: unknown) => names[text(id)] ?? text(id);
  const here = text(place.name);
  const actions: Record<string, Json> = {};
  for (const action of list(look.actions)) { const label = words(action, name); if (label) actions[label] = action; }
  // The world never says which light burns. Being able to put one out tells, but some worlds always offer both.
  const lit = (id: string) => {
    const [canLight, canPutOut] = [`light ${name(id)}` in actions, `put out ${name(id)}` in actions];
    const burning = canPutOut && (!canLight || (known.lit[id] === true && answer.light !== "dark"));
    delete actions[burning ? `light ${name(id)}` : `put out ${name(id)}`];
    return burning;
  };
  const seen = isJson(answer.look) ? list(answer.look.exits).map((exit) => text(exit.name)) : [];
  const exits = [...new Set([...list(look.exits).map((exit) => text(exit.name)), ...seen])].map((exit) => ({
    name: exit, to: known.ways[here]?.[exit] ?? null, open: `go ${exit}` in actions }));
  return {
    known: { ...known, names },
    scene: {
      place: here, description: text(place.description), light: text(answer.light), exits, actions,
      things: things.map((thing) => ({ id: text(thing.id), name: name(thing.id), looks: text(thing.description), carried: thing.carried === true,
        lit: lit(text(thing.id)) })),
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
  };
  for (const wish of [wanted, `${wanted} ${about ?? ""}`]) {
    for (const [label, action] of Object.entries(choices)) {
      if (same(label, wish)) return action.kind === "talk" && about ? { ...action, topic: about } : action;
    }
  }
  return null;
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

const drop = (value: Json): Json => Object.fromEntries(Object.entries(value).filter(([, item]) =>
  item !== undefined && item !== null && item !== "" && !(Array.isArray(item) && item.length === 0)));

/** The place as the model sees it. A place it already knows comes without its description. */
export function showScene(scene: Scene, known: Known, full: boolean): Json {
  const isNew = full || !known.described.includes(scene.place);
  const thing = ({ name, looks, lit }: Scene["things"][number]) => `${name}${lit ? " (lit)" : ""}${isNew && looks ? `: ${looks}` : ""}`;
  return drop({
    // The world names every unlit place "Darkness", which reads like somewhere to go.
    place: scene.light === "dark" ? "a place too dark to see" : scene.place,
    description: isNew && scene.light !== "dark" ? scene.description : undefined,
    beenHereBefore: isNew || scene.light === "dark" ? undefined : true,
    light: scene.light === "lantern" ? "dark, but a burning light shows it" : undefined,
    exits: scene.exits.map(({ name, to }) => (to ? `${name} (to ${to})` : name)),
    here: scene.things.filter((item) => !item.carried).map(thing),
    people: scene.people.map(({ name }) => name),
    carrying: scene.things.filter((item) => item.carried).map(thing),
    canDo: Object.keys(scene.actions),
  });
}

/** Lights that burned before an action and don't after it, unless the player put them out. */
export const wentOut = (before: Scene, after: Scene, label: string): string[] => before.things
  .filter(({ id, name, lit }) => lit && !same(label, `put out ${name}`) && after.things.some((thing) => thing.id === id && !thing.lit))
  .map(({ name }) => `The ${name} has gone out.`);

// Refusals about how the engine is set up, not about the world. Its words for them mean nothing to a player.
const NO_RULE = new Set(["referee-off", "referee-unavailable", "referee-budget", "no-effect"]);

/** What an answer says happened, without the place. */
export function showAnswer(answer: Json): Json {
  const refusal = isJson(answer.refusal) ? answer.refusal : null;
  const noRule = refusal !== null && NO_RULE.has(text(refusal.code));
  const look = isJson(answer.look) ? answer.look : {};
  const over = typeof answer.outcome === "string" && answer.outcome !== "playing";
  return drop({
    refused: refusal && !noRule ? text(refusal.reason) : undefined,
    noRule: noRule ? "The world has no rule for this, so nothing happened. Say so in your own words. If they only wanted a closer look, the description you have is all there is." : undefined,
    said: list(answer.speech).map((line) => ({ who: isJson(line.speaker) ? text(line.speaker.name) : "", words: text(line.text) })),
    // Some worlds repeat the new place's description here.
    told: [...texts(answer.sounds).filter((said) => said !== look.description), ...list(answer.changes).map((change) => text(change.text))],
    found: list(answer.found).map(({ name }) => text(name)),
    ruling: isJson(answer.ruling) ? text(answer.ruling.reason) : undefined,
    message: text(answer.message),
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

/** The whole game so far in a few lines, from the world's own journal. */
export function showRecap(recap: Json, known: Known): Json {
  const name = (id: unknown) => known.names[text(id)] ?? text(id);
  const steps = list(recap.answers).filter((entry) => entry.kind === "action" && isJson(entry.action)).map((entry) => {
    const did = words(entry.action as Json, name) ?? "";
    return (entry.action as Json).kind === "move" ? `${did}, to ${text(entry.place)}` : did;
  });
  return drop({
    place: isJson(recap.place) ? recap.place.name : undefined,
    carrying: list(recap.carried).map(({ id, name: called }) => known.names[text(id)] ?? text(called)),
    score: recap.maximumScore === undefined ? recap.score : `${recap.score} of ${recap.maximumScore}`,
    placesKnown: [...new Set(Object.entries(known.ways).flatMap(([from, ways]) => [from, ...Object.values(ways)]))],
    goals: list(recap.goals).map((goal) => JSON.stringify(goal)),
    heard: known.heard.map(({ who, words: said, place }) => `${who}, at ${place}: "${said}"`),
    steps,
  });
}
