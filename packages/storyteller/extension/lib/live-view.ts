/**
 * What the model is told of a live world: the place as it is now, and what went on there since the
 * player's last message, in names and never ids. The shapes are those of Clockgrove's guest play.
 */

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { drop, list, nameAll, plain, same, text, texts, type Known, type Scene } from "./view.ts";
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

const INPUT = new Map([
  ["write", "text"], ["game-writing", "text"], ["game-account", "answers"],
  ["game-choose", "option"], ["game-orders", "orders"], ["game-hint", "quote"],
]);

const textInput = (field: unknown) => [...INPUT.values()].includes(text(field));

const takesWords = (kind: unknown) => ["say", "whisper", "talk", "emote", "attempt"].includes(text(kind));

const filledWords = (args: Json) => text(args.text) || text(args.word);

/** Resolve only guest action references. Other fields (game, confirmation, etc.) stay private. */
function namedOffer(kind: string, args: Json, targets: Map<unknown, string>) {
  const at = isJson(args.at) ? args.at : {};
  const refs = [
    args.toolId, args.pieceId, args.materialId, args.objectId, args.thingId, args.target, args.targetId, args.containerId,
    args.personId, args.personaId, args.characterId, args.toId, at.objectId, at.personaId, at.characterId,
  ].filter(id => id !== undefined && id !== null);
  if (refs.some(id => !targets.has(id))) return null;
  // Only public action vocabulary belongs in labels. A use can also be an opaque operation id.
  const parts = [kind];
  const verb = text(args.use);
  const use = ["strike", "pry", "open", "consume"].includes(verb);
  if (use && !args.toolId) parts.push(verb);
  for (const id of new Set(refs)) {
    parts.push(targets.get(id)!);
    if (use && id === args.toolId) parts.push("to", verb);
  }
  for (const [role, id] of [["to", args.to], ["into", args.into], ["with", args.with]] as const) {
    if (id == null) continue;
    const name = targets.get(id);
    if (!name) return null;
    parts.push(role, name);
  }
  if (args.exit || at.exit) parts.push(text(args.exit || at.exit));
  if (kind === "vote" && (args.choice === "yes" || args.choice === "no")) parts.push(args.choice);
  const label = parts.join(" ");
  const words = filledWords(args);
  return words ? `${label}: ${words}` : label;
}

/** Index choices by what the player can name. Only the selected label's fields go to the world. */
function choices(may: unknown, visitors: Json[], residents: Json[], things: Json[], carried: string[], hidden: Json[], name: (id: unknown) => string) {
  const people = [...visitors, ...residents];
  const actions: Record<string, Json> = Object.create(null);
  const variants = new Map<string, Json[]>();
  const ready = new Set(isJson(may) ? list(may.act) : []);
  const inputs = isJson(may) ? list(may.inputs) : [];
  const offers = [...ready, ...inputs];
  const plainWait = offers.some(action => action.kind === "wait" && !action.placeId);
  const objects = [...things, ...hidden];
  const targets = new Map([...objects, ...people].map(item => [item.id, name(item.id)]));
  // Older worlds put unfinished speech and target choices in act too.
  for (const offer of offers) {
    const { kind, ...args } = offer;
    if (typeof kind !== "string" || !kind.trim()) continue;
    // Deliberate omissions: look has its own tool, and plain wait already covers waiting here.
    if (kind === "look" || (kind === "wait" && args.placeId && plainWait)) continue;
    // A label may supply a missing field, never change one the world fixed.
    function add(label: string, selected: Json = {}, needsWords = false, input = "") {
      let complete = ready.has(offer) && !needsWords && !input;
      for (const [key, value] of Object.entries(selected)) {
        if (args[key] === undefined) complete = false;
        else if (args[key] !== value) return;
      }
      const action = { kind, args: { ...selected, ...args }, complete, ...(input && { input }) };
      const previous = actions[label];
      // The same dark find can be picked up by name or by its ready id.
      if (kind === "carry" && selected.act === "pickup" && previous?.complete && !complete && !args.thingId) return;
      const alternatives = variants.get(label) ?? [];
      if (!alternatives.some(other => isDeepStrictEqual(other.args, action.args) && other.kind === kind)) alternatives.push(action);
      variants.set(label, alternatives);
      if (previous?.complete && !complete) return;
      // Never silently choose between two games or targets with the same label.
      if (previous && previous.complete === complete && !isDeepStrictEqual(previous, action)) {
        actions[label] = { ambiguous: true, complete };
      } else actions[label] = action;
    }
    if (kind === "go") {
      if (args.exit) add(`go ${text(args.exit)}`);
      else add("go", {}, false, "direction");
    } else if (kind === "vote" && !args.choice) {
      for (const choice of ["yes", "no"]) add(`vote ${choice}`, { choice });
    } else if (kind === "show" || kind === "pass") {
      for (const piece of objects) {
        for (const person of people) {
          add(`${kind} ${name(piece.id)} to ${name(person.id)}`, { pieceId: piece.id, personId: person.id });
        }
      }
      if (!objects.length || !people.length) add(kind, {}, false, "piece and person");
    } else if (kind === "write" && !args.target && !args.objectId) {
      for (const { id } of objects) {
        const words = text(args.text);
        add(`write ${name(id)}${words ? ": " + words : ""}`, { target: id }, false, words ? "" : "text");
      }
      if (!objects.length) add("write", {}, false, "target");
    } else if (kind === "wait") add("wait");
    else if (kind === "game-start" && args.game) add(`start ${text(args.game)}`);
    else if (kind === "game-join" && args.gameId) add("join game");
    else if (kind === "game-agree" && args.gameId) add("agree to end game");
    else if (kind === "game-give-up" && args.gameId) add("give up game");
    else if (kind === "game-pass" && args.gameId) add("pass turn");
    else if (kind === "game-invite" && args.gameId) {
      for (const { id } of args.personaId ? people : visitors) add(`invite ${name(id)} to game`, { personaId: id });
    } else if (kind === "harm-agreement") {
      for (const choice of ["present", "including-away", "withdraw"]) add(`harm-agreement ${choice}`, { choice });
    } else if (kind === "play") {
      for (const { id } of objects) add(`view or play ${name(id)}`, { target: id });
    } else if (kind === "carry") {
      // A dark look supplies no visible target. The world accepts the discovered name.
      if (!args.toId && (!args.act || args.act === "pickup")) {
        for (const item of hidden) {
          const unique = name(item.id) === item.name;
          const thingId = args.thingId === item.id || !unique ? item.id : item.name;
          add(`take ${name(item.id)}`, { act: "pickup", thingId });
        }
      }
      for (const { id } of things) {
        if (args.thingId !== undefined && args.thingId !== id) continue;
        const held = carried.includes(text(id));
        const acts = args.act ? [text(args.act)] : args.toId ? ["give"] : held ? ["drop", "give"] : ["pickup"];
        for (const act of acts) {
          if (act === "give") {
            for (const person of people) add(`give ${name(id)} to ${name(person.id)}`, { act, thingId: id, toId: person.id });
          } else add(`${act === "pickup" ? "take" : act} ${name(id)}`, { act, thingId: id });
        }
      }
    } else if (takesWords(kind)) {
      const words = text(args.text);
      const suffix = words ? `: ${words}` : "";
      if (kind === "whisper" || kind === "talk") {
        for (const { id } of args.personId ? people : kind === "talk" ? residents : visitors) {
          add(`${kind} to ${name(id)}${suffix}`, { personId: id }, !words);
        }
      } else {
        if (kind === "say" && !words) for (const { id } of visitors) add(`say to ${name(id)}`, {}, true);
        add((words && kind === "attempt" ? "try" : kind) + suffix, {}, !words);
      }
    } else {
      const label = namedOffer(kind, args, targets);
      if (!label) continue;
      const field = INPUT.get(kind);
      add(label, {}, false, field && args[field] === undefined ? field : "");
    }
  }
  // Distinct offers can share a phrase. Number them without exposing their fields.
  for (const [label, alternatives] of variants) {
    if (alternatives.length < 2) continue;
    actions[label] = { ...actions[label], numbered: true };
    let number = 1;
    for (const action of alternatives) {
      while (actions[`${label} ${number}`]) number++;
      actions[`${label} ${number++}`] = action;
    }
  }
  // Older worlds let the player address residents without listing talk.
  if (!offers.some(({ kind }) => kind === "talk")) {
    for (const { id } of residents) actions[`talk to ${name(id)}`] = { kind: "talk", args: { personId: id } };
  }
  return actions;
}

/** Reads the world's look into a scene. Names are kept only for who and what is here, so a crowd passing through leaves nothing. */
export function readPlace(look: Json, may: unknown, known: Known, self: string | null): { scene: Scene; known: Known } {
  const place = isJson(look.place) ? look.place : {};
  const here = text(place.name);
  const residents = list(look.residents);
  const visitors = list(look.people).filter(({ id }) => id !== self);
  const people = [...visitors, ...residents];
  const things = [...list(look.things), ...list(look.made)].filter(({ id }) => !people.some((person) => person.id === id));
  const carried = texts(look.inventory);
  const placeId = text(place.id) || here;
  const dark = look.light === "dark";
  const local = known.found?.placeId === placeId ? known.found.items : {};
  // A find authorizes a pickup attempt even when the look cannot confirm its location.
  const items = Object.fromEntries(Object.entries(local).filter(([id]) => !carried.includes(id)));
  const hidden = Object.entries(items).filter(([id]) => !things.some(thing => thing.id === id))
    .map(([id, name]) => ({ id, name }));
  for (const id of carried) {
    if (!things.some(thing => thing.id === id)) {
      things.push({ id, name: known.names[id] ?? (id.startsWith("brought.") ? "item you brought" : "carried item") });
    }
  }
  // A resident's looks are among the world's things.
  const looks = (id: unknown) => text([...list(look.things), ...list(look.people)].find((entry) => entry.id === id)?.description);
  const named = (item: Json, fallback: string) => ({ ...item, name: text(item.name) || known.names[text(item.id)] || fallback });
  const all = nameAll([
    ...things.map(item => named(item, "thing")), ...hidden,
    ...people.map(person => ({ ...named(person, "person"), description: looks(person.id) })),
  ], known.names);
  const names = Object.fromEntries([...things, ...hidden, ...people].map(({ id }) => [text(id), all[text(id)] ?? "unknown"]));
  const name = (id: unknown) => names[text(id)]!;
  const actions = choices(may, visitors, residents, things, carried, hidden, name);
  const exits = list(look.exits).map((exit) => ({ name: text(exit.id), to: text(exit.name) || null }));
  const ways = Object.fromEntries(exits.flatMap(({ name: exit, to }) => (to ? [[exit, to]] : [])));
  return {
    known: { ...known, found: Object.keys(items).length ? { placeId, items } : undefined, names, ways: { ...known.ways, [here]: ways } },
    scene: {
      place: here, placeId, description: text(place.description), exits, actions,
      ...(dark ? { darkFloor: [] } : {}),
      ...(isJson(look.lightLeft) && things.some(thing => thing.lit === true && carried.includes(text(thing.id)))
        ? { lightLeft: `${look.lightLeft.left} of ${look.lightLeft.capacity}` } : {}),
      things: things.map(({ id, name: original, description, lit }) => ({
        id: text(id), name: name(id), looks: text(description), carried: carried.includes(text(id)), lit: lit === true,
        ...(text(original) && original !== name(id) ? { originalName: text(original) } : {}),
      })),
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

/** Compare identities before rendering names. A find can be in reach even in the dark. */
export function departureItems(before: Scene, known: Known, relevant: ReadonlySet<string>) {
  const stayed = new Map<string, string>();
  const finds = known.found?.placeId === before.placeId ? known.found?.items : undefined;
  for (const { id, name } of before.darkFloor ?? []) {
    if (relevant.has(id) || (finds && Object.hasOwn(finds, id))) stayed.set(id, known.names[id] ?? name);
  }
  for (const thing of before.things) {
    if (!thing.carried && (thing.lit || relevant.has(thing.id) || (finds && Object.hasOwn(finds, thing.id)))) {
      stayed.set(thing.id, thing.name);
    }
  }
  return stayed;
}

export function leftBehind(before: Scene, known: Known, after: Scene, relevant: ReadonlySet<string>) {
  if (before.placeId === after.placeId) return;
  const stayed = departureItems(before, known, relevant);
  for (const thing of after.things) stayed.delete(thing.id);
  return stayed.size ? { place: before.place, things: [...stayed.values()] } : undefined;
}

/** How a place looked when it was last told, so that a place that changed meanwhile is told anew. */
const markOf = (scene: Scene): string => {
  const looks = JSON.stringify([scene.description, scene.things.map(({ name, looks: seen }) => [name, seen])]);
  return `${scene.place}\n${createHash("sha256").update(looks).digest("base64url").slice(0, 12)}`;
};

/** The place as it is now. One told before that looks the same comes without its description. */
export function showPlace(scene: Scene, known: Known, full: boolean): Json {
  const isNew = full || !known.described.includes(markOf(scene));
  const labels = Object.keys(scene.actions).filter(label => !scene.actions[label].numbered);
  const filled = (label: string) => {
    const args = scene.actions[label]?.args;
    return isJson(args) && (args.text !== undefined || args.word !== undefined || args.answers !== undefined);
  };
  const prompt = (label: string) => {
    const field = scene.actions[label].input;
    if (!field) return label;
    return !textInput(field) ? `${label} <${field}>` : `${label}: <${field}>`;
  };
  const order = (label: string) => {
    const kind = text(scene.actions[label]?.kind);
    if (kind === "game-agree" || kind === "game-give-up") return 2;
    return kind.startsWith("game-") || kind === "harm-agreement" ? 1 : 0;
  };
  return drop({
    place: scene.place,
    description: isNew ? scene.description : undefined,
    toldBefore: isNew ? undefined : true,
    exits: scene.exits.map(({ name, to }) => (to ? `${name} (to ${to})` : name)),
    here: scene.things.filter(item => !item.carried).map(({ name, looks }) => `${name}${isNew && looks ? `: ${looks}` : ""}`),
    carrying: scene.things.filter(item => item.carried).map(({ name, looks, lit }) => `${name}${lit ? " (lit)" : ""}${isNew && looks ? `: ${looks}` : ""}`),
    lightLeft: scene.lightLeft,
    people: scene.people.length > 0 ? scene.people.map(({ name }) => name) : "nobody else in sight",
    // Words the world has filled in can be a puzzle's answer. A way on or a thing in sight is not.
    onlyOnRequest: labels.filter(filled),
    canDo: labels.filter(label => !GENERAL.has(label) && !filled(label)).sort((a, b) => order(a) - order(b)).map(prompt),
    alwaysThere: [...GENERAL].filter(label => labels.includes(label) && !filled(label)).map((label) => (label === "wait" ? label : `${label === "attempt" ? "try" : label}:`)),
  });
}

/** Remembers that the model was told how this place looks. */
export const toldPlace = (known: Known, scene: Scene): Known => ({
  ...known,
  described: [...known.described.filter((mark) => !mark.startsWith(`${scene.place}\n`)), markOf(scene)],
});

/** What a wish comes to: a call to the world, or why there is none. */
export type Sent = { kind: string; args: Json } | { notInSight: string } | { unclear: true } | { wordless: true } | { unmatched: true } | null;

export function freeAttempt(scene: Scene, words: string): NonNullable<Sent> {
  const attempt = scene.actions.attempt;
  if (!attempt) return { unmatched: true };
  if (attempt.ambiguous) return { unclear: true };
  return { kind: "attempt", args: { ...attempt.args as Json, text: words } };
}

/** The world's call for the model's words, in the place as it is now. */
export function callFor(scene: Scene, wanted: string, about?: string): Sent {
  const direct = listedAction(scene, wanted);
  if (direct) return direct;
  const colon = wanted.indexOf(":");
  if (colon > 0) {
    const label = wanted.slice(0, colon).trim();
    const form = scene.actions[label];
    if (form?.input) return fill(form, wanted.slice(colon + 1).trim());
  }
  const speech = /^\s*(say|whisper|talk)\s+to\s+([^:]+?)\s*(?::\s*(.*))?$/is.exec(wanted);
  if (speech) {
    const [, how = "", to = "", words = ""] = speech;
    const said = words.trim() || (about?.trim() ?? "");
    const unlisted = () => !words.trim() && about?.trim()
      ? freeAttempt(scene, `${wanted.replace(/:\s*$/, "")}: ${about}`)
      : null;
    const person = scene.people.find(({ name }) => same(name, to));
    if (!person) {
      if (scene.things.some(({ name }) => same(name, to))) return unlisted();
      // "talk to Ann about the well" names someone who is here, without the words to say.
      const named = scene.people.some(({ name }) => to.trim().toLowerCase().startsWith(`${name.toLowerCase()} `));
      return named ? { wordless: true } : { notInSight: to.trim() };
    }
    // Speaking to someone aloud is the same however it is put. A whisper is never said aloud instead.
    const labels = how.toLowerCase() === "whisper" ? ["whisper"] : ["talk", "say"];
    const action = labels.map(label => scene.actions[`${label} to ${person.name}`]).find(Boolean);
    if (action?.ambiguous) return { unclear: true };
    // A free attempt cannot guarantee the privacy of a whisper.
    if (!action && how.toLowerCase() === "whisper" && scene.actions.attempt) return { unmatched: true };
    if (!action) return unlisted();
    return said ? { kind: text(action.kind), args: { ...action.args as Json, text: said } } : { wordless: true };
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
    const tried = verb === "try" && !attempt ? listedAction(scene, said) : null;
    if (tried) return tried;
    const action = scene.actions[verb === "try" ? "attempt" : verb];
    if (!action) return null;
    if (action.ambiguous) return { unclear: true };
    return said ? { kind: text(action.kind), args: { ...action.args as Json, text: said } } : { wordless: true };
  }
  // A prefix can still lack an object or recipient. Never complete ready-made words.
  const prefix = plain(wanted);
  if (prefix && Object.entries(scene.actions).some(([label, action]) =>
    !(isJson(action.args) && filledWords(action.args)) &&
    (action.kind === prefix || plain(label).startsWith(prefix + " "))
  )) return { unclear: true };
  return null;
}

/** Keep structured game submissions intact and refuse incomplete answers locally. */
function fill(form: Json, words: string): Sent {
  const field = text(form.input);
  if (!textInput(field)) return { unclear: true };
  if (!words || words === `<${field}>`) return { wordless: true };
  let value: unknown = words;
  if (field === "answers" || field === "orders") {
    try {
      value = JSON.parse(words);
    } catch {
      return { unclear: true };
    }
    if (!Array.isArray(value) || !value.length || !value.every(item => isJson(item) && (field === "answers"
      ? text(item.answer) && text(item.citation)
      : text(item.type) && isJson(item.payload)))) return { unclear: true };
  }
  return { kind: text(form.kind), args: { ...form.args as Json, [field]: value } };
}

/** Match a filled choice before looking for a template. Never normalize the player's words. */
export function listedAction(scene: Scene, wanted: string): Sent {
  const normalized = wanted.replace(/^(play|view(?! or play)|look at|listen to) /i, "view or play ");
  const action = Object.hasOwn(scene.actions, wanted) ? scene.actions[wanted] : Object.entries(scene.actions).find(([label, choice]) =>
    !(isJson(choice.args) && filledWords(choice.args)) && same(label, normalized)
  )?.[1];
  if (action) {
    if (action.ambiguous) return { unclear: true };
    if (action.input) return fill(action, "");
    const kind = text(action.kind);
    const args = action.args as Json;
    if (!takesWords(kind) || args.text) return { kind, args };
    if (kind === "attempt") return { wordless: true };
  }
  const exit = scene.exits.find(({ name }) => same(`go ${name}`, wanted));
  return exit ? { kind: "go", args: { exit: exit.name } } : null;
}
