/**
 * What the model is told of a live world: the place as it is now, and what went on there since the
 * player's last message, in names and never ids. The shapes are those of Clockgrove's guest play.
 */

import { createHash } from "node:crypto";

import { drop, list, nameAll, same, text, texts, type Known, type Scene } from "./view.ts";
import { isJson, type Json } from "./world.ts";

/** Something that went on, as the player could know it. */
export type News =
  | { what: string }
  | { who: string; words: string; toThemAlone?: true; outOfSight?: true }
  | { who: string; does: string; outOfSight?: true };

/** What went on, cut to what a short catch-up can hold. */
export interface Recent {
  since: News[];
  /** How many things were left out to keep it short. */
  leftOut?: number;
  /** The world's own word that some of it can't be known. */
  missed?: string[];
}

/** How many things a catch-up holds at most. */
export const MOST = 12;

/** Whether an item is something a person said or did to be noticed, rather than other news. */
export const spoken = (item: News): boolean => !("what" in item);

/** The world's action kind for each thing the player can do here, by the words the model uses. */
const GENERAL = new Set(["say", "emote", "attempt", "wait"]);

/** Reads the world's look into a scene. Names are kept only for who and what is here, so a crowd passing through leaves nothing. */
export function readPlace(look: Json, may: unknown, known: Known, self: string | null): { scene: Scene; known: Known } {
  const place = isJson(look.place) ? look.place : {};
  const here = text(place.name);
  const residents = list(look.residents);
  const visitors = list(look.people).filter(({ id }) => id !== self);
  const people = [...visitors, ...residents];
  const things = [...list(look.things), ...list(look.made)].filter(({ id }) => !people.some((person) => person.id === id));
  const carried = texts(look.inventory);
  for (const id of carried) {
    if (id.startsWith("brought.") && !things.some(thing => thing.id === id)) {
      things.push({ id, name: known.names[id] ?? "item you brought" });
    }
  }
  // A resident's looks are among the world's things.
  const looks = (id: unknown) => text([...list(look.things), ...list(look.people)].find((entry) => entry.id === id)?.description);
  const all = nameAll([...things, ...people.map((person) => ({ ...person, description: looks(person.id) }))], known.names);
  const names = Object.fromEntries([...things, ...people].map(({ id }) => [text(id), all[text(id)] ?? text(id)]));
  const name = (id: unknown) => names[text(id)]!;
  const offered = isJson(may) ? list(may.act) : [];
  const actions: Record<string, Json> = {};
  for (const { id } of things) {
    if (offered.some(action => action.kind === "play")) actions[`view or play ${name(id)}`] = { kind: "play", args: { target: id } };
    if (carried.includes(text(id)) && offered.some(action => action.kind === "carry")) {
      actions[`drop ${name(id)}`] = { kind: "carry", args: { act: "drop", thingId: id } };
    }
  }
  for (const { kind, exit } of offered) if (kind === "go") actions[`go ${text(exit)}`] = { kind: "go", args: { exit } };
  for (const { kind, ...args } of offered) {
    if (kind === "game-start") actions[`start ${text(args.game)}`] = { kind, args };
    if (kind === "game-join") actions["join game"] = { kind, args };
    if (kind === "game-agree") actions["agree to end game"] = { kind, args };
    if (kind === "game-give-up") actions["give up game"] = { kind, args };
    if (kind === "game-invite") {
      for (const { id } of visitors) actions[`invite ${name(id)} to game`] = { kind, args: { ...args, personaId: id } };
    }
  }
  for (const { id } of visitors) {
    if (offered.some(({ kind }) => kind === "say")) actions[`say to ${name(id)}`] = { kind: "say", args: {} };
    if (offered.some(({ kind, personId }) => kind === "whisper" && personId === id)) {
      actions[`whisper to ${name(id)}`] = { kind: "whisper", args: { personId: id } };
    }
  }
  for (const { id } of residents) actions[`talk to ${name(id)}`] = { kind: "talk", args: { personId: id } };
  for (const kind of GENERAL) if (offered.some((action) => action.kind === kind)) actions[kind] = { kind, args: {} };
  const exits = list(look.exits).map((exit) => ({ name: text(exit.id), to: text(exit.name) || null }));
  const ways = Object.fromEntries(exits.flatMap(({ name: exit, to }) => (to ? [[exit, to]] : [])));
  return {
    known: { ...known, names, ways: { ...known.ways, [here]: ways } },
    scene: {
      place: here, description: text(place.description), exits, actions,
      ...(isJson(look.lightLeft) && things.some(thing => thing.lit === true && carried.includes(text(thing.id)))
        ? { lightLeft: `${look.lightLeft.left} of ${look.lightLeft.capacity}` } : {}),
      things: things.map(({ id, description, lit }) => ({ id: text(id), name: name(id), looks: text(description), carried: carried.includes(text(id)), lit: lit === true })),
      people: people.map(({ id }) => ({ id: text(id), name: name(id) })),
    },
  };
}

/** What the world says went on, oldest first, with whoever is not in sight now marked so. */
export function readNews(
  answer: Json,
  scene: Pick<Scene, "people"> = { people: [] },
  names: Record<string, string> = Object.create(null),
): { news: News[]; missed: string[] } {
  const items = list(answer.items);
  const news = items.map((item): News => {
    if (!isJson(item.speech)) return { what: text(item.text) };
    const { speech } = item;
    const speaker = isJson(speech.speaker) ? speech.speaker : {};
    const id = text(speaker.id);
    const who = scene.people.find((person) => person.id === id)?.name ?? names[id] ?? text(speaker.name);
    const outOfSight = scene.people.some((person) => person.id === id) ? {} : { outOfSight: true as const };
    if (speech.kind === "emote") return { who, does: text(speech.text), ...outOfSight };
    return { who, words: text(speech.text), ...(speech.kind === "whisper" ? { toThemAlone: true as const } : {}), ...outOfSight };
  });
  // Each item that isn't speech also stands in `perceived`, after the world's word that some of it was missed.
  const lines = texts(answer.perceived);
  return { news, missed: lines.slice(0, Math.max(0, lines.length - news.filter((item) => !spoken(item)).length)) };
}

/** Keeps a catch-up short: words to the player first, then what others said, then other news, the newest of each. */
export function shorten({ news, missed }: { news: News[]; missed: string[] }): Recent {
  const weight = (item: News) => ("toThemAlone" in item ? 2 : spoken(item) ? 1 : 0);
  const kept = new Set([...news.keys()].sort((a, b) => weight(news[b]!) - weight(news[a]!) || b - a).slice(0, MOST));
  return {
    since: news.filter((_, index) => kept.has(index)),
    ...(news.length > MOST ? { leftOut: news.length - MOST } : {}),
    ...(missed.length > 0 ? { missed } : {}),
  };
}

/** How a place looked when it was last told, so that a place that changed meanwhile is told anew. */
const markOf = (scene: Scene): string => {
  const looks = JSON.stringify([scene.description, scene.things.map(({ name, looks: seen }) => [name, seen])]);
  return `${scene.place}\n${createHash("sha256").update(looks).digest("base64url").slice(0, 12)}`;
};

/** The place as it is now. One told before that looks the same comes without its description. */
export function showPlace(scene: Scene, known: Known, full: boolean): Json {
  const isNew = full || !known.described.includes(markOf(scene));
  const labels = Object.keys(scene.actions);
  return drop({
    place: scene.place,
    description: isNew ? scene.description : undefined,
    toldBefore: isNew ? undefined : true,
    exits: scene.exits.map(({ name, to }) => (to ? `${name} (to ${to})` : name)),
    here: scene.things.filter(item => !item.carried).map(({ name, looks }) => `${name}${isNew && looks ? `: ${looks}` : ""}`),
    carrying: scene.things.filter(item => item.carried).map(({ name, looks, lit }) => `${name}${lit ? " (lit)" : ""}${isNew && looks ? `: ${looks}` : ""}`),
    lightLeft: scene.lightLeft,
    people: scene.people.length > 0 ? scene.people.map(({ name }) => name) : "nobody else in sight",
    canDo: labels.filter((label) => !GENERAL.has(label)),
    alwaysThere: labels.filter((label) => GENERAL.has(label)).map((label) => (label === "wait" ? label : `${label === "attempt" ? "try" : label}:`)),
  });
}

/** Remembers that the model was told how this place looks. */
export const toldPlace = (known: Known, scene: Scene): Known => ({
  ...known,
  described: [...known.described.filter((mark) => !mark.startsWith(`${scene.place}\n`)), markOf(scene)],
});

/** What a wish comes to: a call to the world, or why there is none. */
export type Sent = { kind: string; args: Json } | { notInSight: string } | { wordless: true } | null;

/** The world's call for the model's words, in the place as it is now. */
export function callFor(scene: Scene, wanted: string, about?: string): Sent {
  const label = Object.keys(scene.actions).find(key =>
    ["play", "bring", "carry"].includes(text(scene.actions[key]?.kind)) &&
    same(key, wanted.replace(/^(play|view(?! or play)|look at|listen to) /i, "view or play ")));
  if (label) return scene.actions[label] as { kind: string; args: Json };
  const speech = /^\s*(say|whisper|talk)\s+to\s+([^:]+?)\s*(?::\s*(.*))?$/is.exec(wanted);
  if (speech) {
    const [, how = "", to = "", words = ""] = speech;
    const said = words.trim() || (about?.trim() ?? "");
    const person = scene.people.find(({ name }) => same(name, to));
    if (!person) {
      if (scene.things.some(({ name }) => same(name, to))) return null;
      // "talk to Ann about the well" names someone who is here, without the words to say.
      const named = scene.people.some(({ name }) => to.trim().toLowerCase().startsWith(`${name.toLowerCase()} `));
      return named ? { wordless: true } : { notInSight: to.trim() };
    }
    // Speaking to someone aloud is the same however it is put. A whisper is never said aloud instead.
    const labels = how.toLowerCase() === "whisper" ? ["whisper"] : ["talk", "say"];
    const action = labels.map((label) => scene.actions[`${label} to ${person.name}`]).find(Boolean) as { kind: string; args: Json } | undefined;
    if (!action) return null;
    return said ? { kind: action.kind, args: { ...action.args, text: said } } : { wordless: true };
  }
  // A named gesture is still visible to everyone. Only the gesture goes to the world.
  const attempt = /^\s*(try)\s+to\s+(.+)$/is.exec(wanted);
  const general = attempt
    ?? /^\s*(emote)\s+to\s+[^:]+(?::\s*(.*))?$/is.exec(wanted)
    ?? /^\s*(say|emote|try)\s*(?::\s*(.*))?$/is.exec(wanted);
  if (general) {
    const [, how = "", words = ""] = general;
    const verb = how.toLowerCase();
    const said = words.trim() || (about?.trim() ?? "");
    const tried = verb === "try" && !attempt ? doing(scene, said) : null;
    if (tried) return tried;
    const action = scene.actions[verb === "try" ? "attempt" : verb] as { kind: string; args: Json } | undefined;
    if (!action) return null;
    return said ? { kind: action.kind, args: { text: said } } : { wordless: true };
  }
  const direct = doing(scene, wanted);
  if (direct) return direct;
  if (scene.actions.attempt && /^(take|light|drop|use) /i.test(wanted)) return { kind: "attempt", args: { text: wanted } };
  return null;
}

/** Going and waiting. An exit that is shut can still be tried, since the world says why. */
function doing(scene: Scene, wanted: string): { kind: string; args: Json } | null {
  if (same(wanted, "wait")) return (scene.actions.wait as { kind: string; args: Json } | undefined) ?? null;
  const label = Object.keys(scene.actions).find(key => same(key, wanted) && text(scene.actions[key]?.kind).startsWith("game-"));
  if (label) return scene.actions[label] as { kind: string; args: Json };
  const exit = scene.exits.find(({ name }) => same(`go ${name}`, wanted));
  return exit ? { kind: "go", args: { exit: exit.name } } : null;
}
