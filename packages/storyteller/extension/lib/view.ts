/** Shared names, places and routes for guest play. */

import { isJson, type Json } from "./world.ts";

/** The place the player is in now, as the world's last look gave it. Ids stay here. */
export interface Scene {
  place: string;
  placeId?: string;
  description: string;
  lightLeft?: string;
  /** Last seen on this floor, hidden by darkness. Never offered as visible targets. */
  darkFloor?: { id: string; name: string }[];
  exits: { name: string; to: string | null }[];
  things: { id: string; name: string; originalName?: string; looks: string; carried: boolean; lit: boolean }[];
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
  /** Finds can still be taken when the next look shows nothing. */
  found?: { placeId: string; items: Record<string, string> };
  /** Places the model has been told about in full. */
  described: string[];
}

export const newKnown = (): Known => ({ ways: {}, names: {}, described: [] });

export const text = (value: unknown) => (typeof value === "string" ? value : "");
export const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : []);
export const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
export const same = (a: string, b: string) => plain(a) === plain(b);
/** Names are compared without case, spare spaces or a leading "the". */
export const plain = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ").replace(/\bthe /g, "");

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

/**
 * Looking needs no turn and no call: the last look holds how everything is. Someone the world gives no
 * conversation can still be met, since what they say then stands in how they are described.
 */
export function lookAt(scene: Scene, wanted: string): Json | null {
  if (/^(?:look(?: around(?: room)?)?|search)$/.test(plain(wanted))) {
    return { place: scene.place, description: scene.description,
      here: scene.things.filter(({ carried }) => !carried).map(({ name }) => name),
      people: scene.people.map(({ name }) => name) };
  }
  const inspection = /^(?:examine|look\s+at|search(?:\s+for)?|read)\s+(.+)$/i.exec(wanted.trim())?.[1];
  if (!inspection) {
    const thing = scene.things.find(({ name }) => same(`talk to ${name}`, wanted));
    return thing ? { looks: thing.looks, note: "They can't be asked. If their words here answer the player, say those again. Otherwise they didn't tell." } : null;
  }
  const matches = scene.things.filter(({ name, originalName }) =>
    same(name, inspection) || (originalName && same(originalName, inspection)));
  if (matches.length) {
    if (!matches.some(thing => thing.looks.trim())) return null;
    if (matches.length === 1) return { looks: matches[0]!.looks };
    return { looks: matches.map(({ name, looks }) => looks ? `${name}: ${looks}` : name).join("\n") };
  }
  // Scenery such as a door can be mentioned only in the place's description.
  const target = plain(inspection).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mentioned = new RegExp(`(?<![\\p{L}\\p{N}_])${target}(?![\\p{L}\\p{N}_])`, "u").test(plain(scene.description));
  if (!scene.description.trim() || (!same(inspection, scene.place) && !same(inspection, "room") && !mentioned)) return null;
  return { note: "This is what can be seen. Whether there is more to find is not known.", description: scene.description };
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

export const drop = (value: Json): Json => Object.fromEntries(Object.entries(value).filter(([, item]) =>
  item !== undefined && item !== null && item !== "" && !(Array.isArray(item) && item.length === 0)));

// Refusals about how the engine is set up, not about the world. Its words for them mean nothing to a player.
export const NO_RULE = new Set(["referee-off", "referee-unavailable", "referee-budget", "no-effect"]);
