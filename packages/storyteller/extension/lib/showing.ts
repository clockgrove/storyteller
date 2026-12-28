/** What a player has been shown, and what their message calls for: a painting, a picture, a clip or only a reaction. */

import { MEDIA_DESK_RETURN_AFTER_MS } from "@clockgrove/client";

import { readPlace } from "./live-view.ts";
import { list, newKnown, text } from "./view.ts";
import { isJson, type Json } from "./world.ts";

/** One of the world's answers, as the world gave it, and the one the player was shown before it. */
export interface Pair {
  answer: Json;
  before: Json | null;
}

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
  /** The last action, with the answer before it. */
  acted: Pair | null;
  /** The player asked to hear the place. */
  asked: boolean;
}

export interface Showing {
  pictures: boolean;
  /** "some" is a clip on a return or when asked, "on" is one for every message too. */
  sound: "off" | "some" | "on";
  /** When the player last wrote. */
  wrote: number | null;
  turn: Turn;
  /** The world's pass for its media desk, sealed, or that there was none. Asked for again after `until`. */
  pass: { until: number; sealed: string | null; refused: Record<string, string> } | null;
}

const newTurn = (sequence: number, before: Json | null = null): Turn =>
  ({ sequence, before, answer: null, back: false, looked: false, acted: null, asked: false });

export const newShowing = (): Showing => ({ pictures: true, sound: "some", wrote: null, turn: newTurn(-1), pass: null });

/** Begins a message, unless an earlier tool call in it already did. */
export function opened(showing: Showing, sequence: number, now: number): Showing {
  const { turn, wrote } = showing;
  if (turn.sequence === sequence) return showing;
  const before = turn.answer ?? turn.before;
  const back = before !== null && wrote !== null && now - wrote >= MEDIA_DESK_RETURN_AFTER_MS;
  return { ...showing, wrote: now, turn: { ...newTurn(sequence, before), back } };
}

/** The player's choices go with them to a new game. What the old one showed, and its pass, do not. */
export const restarted = (showing: Showing | null): Showing | null =>
  showing && { ...showing, turn: newTurn(showing.turn.sequence), pass: null };

/** Only facts in this guest's look and perceptions, never the envelope, other guests' answers or credentials. */
export function visibleTurn(
  look: Json, answer: Json, guestId: string | null, world: string | null,
  scene = readPlace(look, answer.may, newKnown(), guestId).scene,
): Json {
  const place = isJson(look.place) ? look.place : {};
  const residents = list(look.residents);
  // Inventory-only items have no looks, but the desk requires a nonempty description.
  const thing = ({ id, name, looks, lit }: typeof scene.things[number]) => ({ id, name, description: looks || name, lit });
  const outcome = isJson(answer.outcome) ? answer.outcome : {};
  const perceived = list(answer.items).map(({ text: words, speech }) => {
    if (isJson(speech) && isJson(speech.speaker)) {
      const { name, kind } = speech.speaker;
      return { speech: { speaker: { name, kind }, kind: speech.kind, text: speech.text } };
    }
    return { text: text(words) };
  });
  return {
    gameId: world ?? "town", guestId, turn: 0, score: 0, outcome: "playing",
    // Guest looks omit lighting in ordinary visibility. The desk requires the light field.
    light: look.light === "dark" || look.light === "lantern" ? look.light : "daylight",
    look: { ok: true, spaceId: place.id, name: place.name, description: text(place.description),
      exits: list(look.exits).map(({ id, name, to }) => ({ name: text(id) || text(name), ...(to ? { to, destination: name } : {}) })),
      entities: scene.things.filter(item => !item.carried).map(thing) },
    people: scene.people.map(({ id, name }) => ({ id, name, kind: residents.some(person => person.id === id) ? "inhabitant" : "visitor" })),
    inventory: scene.things.filter(item => item.carried).map(thing),
    heard: list(look.heard).map(({ sound, exit, text }) => ({ sound, exit, text })),
    radio: { perceived, told: text(outcome.text) || text(outcome.reason) || undefined },
  };
}

/** Takes in one of the world's answers: to a look, to an action, or asked for only to show it. */
export function saw(showing: Showing | null, answer: unknown, how: "looked" | "checked" | "acted"): Showing | null {
  if (!showing || !isJson(answer)) return showing;
  const { turn } = showing;
  return {
    ...showing,
    turn: { ...turn, answer, ...(how === "checked" ? {} : how === "looked" ? { looked: true } : { acted: { answer, before: turn.answer ?? turn.before } }) },
  };
}


/** All of an answer that a picture would draw, without its words. */
function visible({ look, light, inventory, people }: Json): string {
  const place = isJson(look) ? look : {};
  const things = (value: unknown) => list(value).map(({ description: _words, ...thing }) => thing);
  return JSON.stringify([place.ok, place.spaceId ?? place.name, light, things(place.exits), things(place.entities), things(inventory), things(people)]);
}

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
  const changed = acted !== null && (before === null || answer === null || visible(before) !== visible(answer));
  const picture = back ? { asked: "return" as const } : changed ? {} : looked ? { asked: "look" as const } : null;
  return {
    picture: pictures ? picture : null,
    react: acted !== null && !changed && !(pictures && picture),
    clip: asked || (back && sound !== "off"),
    voiced: sound === "on" && answer !== null && (!asked || acted !== null || looked),
  };
}
