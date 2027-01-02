/** What a player has been shown, and what their message calls for: a painting, a picture, a clip or only a reaction. */

import { RETURN_AFTER_MS } from "@clockgrove/client";

import type { Availability } from "./turn-media.ts";
import { readPlace } from "./live-view.ts";
import { list, newKnown, text } from "./view.ts";
import { isJson, type Json } from "./world.ts";

/** What one message did. A message can take several tool calls, and gets one picture for them all. */
interface Turn {
  sequence: number;
  /** The last answer from earlier messages. */
  before: Json | null;
  /** The last answer in this one. */
  answer: Json | null;
  /** The message came after a long quiet. */
  back: boolean;
  looked: boolean;
  acted: boolean;
  /** An action in this message lost its answer before we saw the place. */
  lostAnswer?: boolean;
  /** Sealed keyed actions for radio. An empty list means an attempted action, never a fresh look. */
  radio?: string[];
  /** The player asked to hear the place. */
  asked: boolean;
}

export interface Showing {
  pictures: boolean;
  /** "some" is a clip on a return, when asked or when what they hear changes, "on" is one for every message too. */
  sound: "off" | "some" | "on";
  /** When the player last wrote. */
  wrote: number | null;
  turn: Turn;
  availability: (Availability & { until: number }) | null;
}

const newTurn = (sequence: number, before: Json | null = null): Turn =>
  ({ sequence, before, answer: null, back: false, looked: false, acted: false, asked: false });

export const newShowing = (): Showing => ({ pictures: true, sound: "some", wrote: null, turn: newTurn(-1), availability: null });

/** Begins a message, unless an earlier tool call in it already did. */
export function opened(showing: Showing, sequence: number, now: number): Showing {
  const { turn, wrote } = showing;
  if (turn.sequence === sequence) return showing;
  const before = turn.answer ?? turn.before;
  const back = before !== null && wrote !== null && now - wrote >= RETURN_AFTER_MS;
  return { ...showing, wrote: now, turn: { ...newTurn(sequence, before), back } };
}

/** The player's choices go with them to a new game. What the old one showed, and its media choices, do not. */
export const restarted = (showing: Showing | null): Showing | null =>
  showing && { ...showing, turn: newTurn(showing.turn.sequence), availability: null };

/** Compare visible changes locally. The world composes its own pictures and sound. */
export function visibleTurn(
  look: Json, answer: Json, guestId: string | null,
  scene = readPlace(look, answer.may, newKnown(), guestId).scene,
): Json {
  const place = isJson(look.place) ? look.place : {};
  const residents = list(look.residents);
  // Inventory-only items have no looks, so use their names.
  const thing = ({ id, name, looks, lit }: typeof scene.things[number]) => ({ id, name, description: looks || name, lit });
  return {
    // Guest looks omit lighting in ordinary visibility.
    light: look.light === "dark" || look.light === "lantern" ? look.light : "daylight",
    look: { ok: true, spaceId: place.id, name: place.name, description: text(place.description),
      exits: list(look.exits).map(({ id, name, to }) => ({ name: text(id) || text(name), ...(to ? { to, destination: name } : {}) })),
      entities: scene.things.filter(item => !item.carried).map(thing) },
    people: scene.people.map(({ id, name }) => ({ id, name, kind: residents.some(person => person.id === id) ? "inhabitant" : "visitor" })),
    inventory: scene.things.filter(item => item.carried).map(thing),
    heard: list(look.heard).map(({ sound }) => text(sound)),
  };
}

/** Takes in one of the world's answers: to a look, to an action, or asked for only to show it. */
export function saw(showing: Showing | null, answer: unknown, how: "looked" | "checked" | "acted"): Showing | null {
  if (!showing || !isJson(answer)) return showing;
  const { turn } = showing;
  return {
    ...showing,
    turn: { ...turn, answer, ...(how === "checked" ? {} : how === "looked" ? { looked: true } : { acted: true }) },
  };
}

/** Identify the place a picture belongs to, even if the media request reaches the world late. */
export function picturePlace(answer: unknown): string | undefined {
  if (!isJson(answer) || !isJson(answer.look)) return;
  return text(answer.look.spaceId) || text(answer.look.name) || undefined;
}

/** All of an answer that a picture would draw, without its words. */
function visible({ look, light, inventory, people }: Json): string {
  const place = isJson(look) ? look : {};
  const things = (value: unknown) => list(value).map(({ description: _words, ...thing }) => thing);
  return JSON.stringify([place.ok, place.spaceId ?? place.name, light, things(place.exits), things(place.entities), things(inventory), things(people)]);
}

/** The sounds that can be heard, wherever they come from. Walking on within earshot of the same ones is no change. */
const audible = (answer: Json | null) => JSON.stringify([...new Set(Array.isArray(answer?.heard) ? answer.heard : [])].sort());

export interface Due {
  /** `asked` is for a painting, which takes time and comes after the words. */
  picture: { asked?: "look" | "return" } | null;
  /** Something was done, and there is nothing new to see. */
  react: boolean;
  clip: boolean;
  voiced: boolean;
}

/** What this message calls for. A return comes first, then what an action changed, then a look. */
export function due({ pictures, sound, turn: { before, answer, back, looked, acted, asked } }: Showing): Due {
  const changed = acted && (before === null || answer === null || visible(before) !== visible(answer));
  const picture = back ? { asked: "return" as const } : changed ? {} : looked ? { asked: "look" as const } : null;
  return {
    picture: pictures ? picture : null,
    react: acted && !changed && !(pictures && picture),
    clip: asked || (sound !== "off" && (back || (answer !== null && audible(before) !== audible(answer)))),
    voiced: sound === "on" && answer !== null && (!asked || acted || looked),
  };
}
