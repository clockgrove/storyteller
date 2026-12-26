/**
 * A live world on a local port that speaks MCP over HTTP: two places, people who come, talk and go, and a
 * clock only the test moves. Its answers have the shapes Clockgrove 0.210 gives a guest (`shared_join`,
 * `shared_look`, `shared_say` and the rest): each call hands over, once, what the guest perceived since the last.
 */

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { isDeepStrictEqual } from "node:util";

import { MEDIA_KINDS } from "@clockgrove/client";

import type { Json } from "../extension/lib/world.ts";

type Spot = "square" | "inn";
interface Body { id: string; name: string; at: Spot | null; token: string; unread: Json[]; missed: boolean; quietFor: number }

const PLACES: Record<Spot, { name: string; description: string; exits: Record<string, Spot>; things: Json[] }> = {
  square: { name: "Market square", description: "Stalls around a dry fountain.", exits: { north: "inn" }, things: [{ id: "town.fountain", name: "fountain", description: "Dry, with a coin in it." }] },
  inn: { name: "The Heron", description: "A low room that smells of smoke.", exits: { south: "square" }, things: [{ id: "town.hearth", name: "hearth", description: "Still warm." }] },
};
const KEEPER = { id: "town.keeper", name: "Marta" };

export interface LiveWorld {
  url: string;
  mediaPass?: string;
  mediaRequests: string[];
  mediaFailure?: { path: string; status: number };
  /** Every tool call, as the world received it. */
  calls: { name: string; arguments: Json }[];
  /** Every guest the world let in, by the order they came. */
  guests: Body[];
  /** Someone else in the world, who acts when the test says so. */
  person(name: string, at?: Spot): { id: string; says(text: string): void; whispers(to: Body, text: string): void; emotes(text: string): void; goes(exit: string): void };
  /** Lets time go by. The world's own rule says what becomes of a guest who was quiet that long. */
  pass(minutes: number): void;
  /** The world's rule for a quiet guest. None at first. */
  rule: ((guest: Body, minutes: number) => void) | null;
  /** Moves someone, telling those who can see it. */
  move(who: Body, to: Spot | null): void;
  /** Changes what happens to the next call of a tool: its answer is lost after it was done, or the world fails at once. */
  next: { tool: string; what: "lose-answer" | "pending" | "before" ; then?: () => void }[];
  /** Whether the world lets guests in, and whether one taken out of the place may come back. */
  open: boolean;
  readmits: boolean;
  close(): void;
}

export async function liveWorld(): Promise<LiveWorld> {
  const bodies: Body[] = [];
  const done = new Map<string, Json>();
  let events = 0;
  const speaker = ({ id, name }: Body) => ({ id, name, kind: "visitor" });
  const tell = (to: Body, item: Json) => void to.unread.push({ ...item, eventIds: [`event-${++events}`] });
  const others = (who: Body) => bodies.filter((body) => body !== who && body.at !== null && body.at === who.at);
  const speech = (who: Body, kind: string, text: string) => ({ category: "speech", speech: { speaker: speaker(who), kind, text } });
  const move = (who: Body, to: Spot | null) => {
    if (who.at) for (const other of others(who)) tell(other, { category: "movement", text: `${who.name} left ${PLACES[who.at].name}.`, personId: who.id, placeId: `town.${who.at}` });
    who.at = to;
    if (to) for (const other of others(who)) tell(other, { category: "movement", text: `${who.name} moved into ${PLACES[to].name}.`, personId: who.id, placeId: `town.${to}` });
  };
  const add = (name: string, at: Spot, prefix: string): Body => {
    const id = `${prefix}${randomUUID().replaceAll("-", "")}`;
    const body: Body = { id, name: name || `Guest ${id.slice(prefix.length, prefix.length + 6)}`, at, token: `eyJ.${randomUUID()}.sig`, unread: [], missed: false, quietFor: 0 };
    bodies.push(body);
    return body;
  };

  const look = (who: Body): Json => {
    const place = PLACES[who.at!];
    const people = others(who).map(speaker);
    const residents = who.at === "inn" ? [KEEPER] : [];
    return {
      place: { id: `town.${who.at}`, name: place.name, description: place.description },
      exits: Object.entries(place.exits).map(([id, to]) => ({ id, name: PLACES[to].name, to: `town.${to}` })),
      things: [...place.things, ...residents.map((resident) => ({ ...resident, description: "She keeps the inn." }))],
      people, ...(residents.length > 0 ? { residents } : {}),
      actions: [
        ...Object.keys(place.exits).map((exit) => ({ kind: "go", exit })), { kind: "say" }, { kind: "attempt" }, { kind: "emote" },
        ...people.map(({ id }) => ({ kind: "whisper", personId: id })), ...residents.map(({ id }) => ({ kind: "talk", personId: id })),
        { kind: "wait" }, { kind: "look", placeId: `town.${who.at}` }, { kind: "wait", placeId: `town.${who.at}` },
      ],
    };
  };
  const unread = (who: Body): Json => {
    const items = who.unread.splice(0);
    const gap = who.missed ? ["Some of what happened here passed you by."] : [];
    who.missed = false;
    return { perceived: [...gap, ...items.flatMap((item) => (typeof item.text === "string" ? [item.text] : []))], speech: items.flatMap((item) => (item.speech ? [item.speech] : [])), items };
  };
  const refused = (status: number, error: string, reason?: string): Json => ({ ok: false, status, error, ...(reason ? { reason } : {}) });

  const world: Omit<LiveWorld, "url" | "close"> = {
    mediaRequests: [], calls: [], guests: [], rule: null, next: [], open: true, readmits: true, move,
    person(name, at = "square") {
      const body = add(name, at, "persona-");
      return {
        id: body.id,
        says: (text) => others(body).forEach((other) => tell(other, speech(body, "say", text))),
        whispers: (to, text) => tell(to, speech(body, "whisper", text)),
        emotes: (text) => others(body).forEach((other) => tell(other, speech(body, "emote", text))),
        goes: (exit) => move(body, PLACES[body.at!].exits[exit]!),
      };
    },
    pass(minutes) {
      for (const guest of world.guests) world.rule?.(guest, (guest.quietFor += minutes));
    },
  };

  const answer = (name: string, args: Json): Json => {
    if (!world.open) return refused(403, "guests-not-shared", "This world does not let guests join its shared space.");
    if (name === "shared_join" && args.token === undefined) {
      const guest = add("", "square", "persona-guest-");
      world.guests.push(guest);
      others(guest).forEach((other) => tell(other, { category: "join", text: `${guest.name} joined Market square.` }));
      return { token: guest.token, personaId: guest.id, narrator: null, howTo: "Look around, wait, or greet everyone.", suggestions: [], look: look(guest), ...unread(guest) };
    }
    const me = world.guests.find(({ token }) => token === args.token);
    if (!me) return refused(401, "invalid-token");
    me.quietFor = 0;
    if (name === "shared_join") {
      if (!me.at && !world.readmits) return { ...refused(409, "entry-denied", "The gate is shut for the night."), token: me.token };
      if (!me.at) move(me, "square");
      return { token: me.token, personaId: me.id, narrator: null, howTo: "Look around.", suggestions: [], look: look(me), ...unread(me) };
    }
    if (!me.at) return refused(409, "not-joined", "Join as a visitor first.");
    if (name === "shared_look") return { ...look(me), ...unread(me) };
    const key = args.key ?? args.talkId;
    if (typeof key === "string" && done.has(key)) return done.get(key)!;
    const outcome = act(me, name, args);
    if (outcome.ok === false) return outcome;
    const result = { outcome, look: look(me), ...(outcome.status === "refused" ? {} : unread(me)) };
    if (typeof key === "string") done.set(key, result);
    return result;
  };
  const act = (me: Body, name: string, args: Json): Json => {
    const words = String(args.text ?? "");
    if (name === "shared_wait") return { status: "waited" };
    if (name === "shared_go") {
      const to = PLACES[me.at!].exits[String(args.exit)];
      if (!to) return { status: "refused", code: "no-exit", reason: "There is no way through there." };
      move(me, to);
      return { status: "committed", placeId: `town.${to}`, text: `You arrive in ${PLACES[to].name}.` };
    }
    if (name === "shared_attempt") {
      return words.includes("coin") ? { status: "committed", ruling: { reason: "The coin is stuck fast." }, text: "The coin is stuck fast." }
        : { status: "refused", code: "referee-off", reason: "Free-form words are switched off in this world." };
    }
    if (name === "shared_talk") {
      if (me.at !== "inn" || args.personId !== KEEPER.id) return refused(422, "unknown-id");
      const reply = "The river road is shut.";
      const line = (body: Body) => tell(body, { category: "speech", speech: { speaker: { ...KEEPER, kind: "inhabitant" }, kind: "say", text: reply } });
      [me, ...others(me)].forEach(line);
      return { status: "committed", talkId: args.talkId, text: `You said: ${words}`, reply: { speaker: KEEPER, text: reply } };
    }
    if (name === "shared_whisper") {
      const to = others(me).find(({ id }) => id === args.personId);
      if (!to) return refused(422, "unknown-id", "That is not someone the current look lists. Look again and use one of its ids.");
      tell(to, speech(me, "whisper", words));
      return { status: "committed", text: `You whispered to ${to.name}: ${words}` };
    }
    const kind = name === "shared_emote" ? "emote" : "say";
    others(me).forEach((other) => tell(other, speech(me, kind, words)));
    return { status: "committed", text: `You ${kind === "say" ? "said" : "emoted"}: ${words}` };
  };

  const scope = { tenantId: "t", worldId: "town", timelineId: "main", spaceId: "town.square" };
  const joined = new Set<string>();
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const path = request.url!;
    if (path.startsWith("/v1/")) {
      world.mediaRequests.push(path);
      const reply = (status: number, value: Json) => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      const guest = world.guests.find(({ token }) => request.headers.authorization === `Bearer ${token}`);
      if (!guest) return reply(401, { error: "invalid-token" });
      if (world.mediaFailure?.path === path) return reply(world.mediaFailure.status, { error: "not-now" });
      if (path === "/v1/private-games/guest" && request.method === "GET") return reply(200, { issuer: "town", subject: "guest", scope });
      if (request.method !== "POST") return reply(405, {});
      const { version, presents, forms, ...named } = JSON.parse(body);
      if (!isDeepStrictEqual(named, scope)) return reply(400, { error: "invalid" });
      if (path === "/v1/runtime/guests/join") {
        joined.add(guest.token);
        return reply(200, { principalId: "guest:1", personaId: guest.id });
      }
      if (path !== "/v1/runtime/settings" || !joined.has(guest.token)) return reply(403, { error: "not-a-visitor" });
      return reply(200, {
        version, ...scope, privacyCeiling: { version: 1, allowedCategories: ["public_scene"] },
        safety: { rules: [], freeText: { status: "allowed" } }, forms,
        media: Object.fromEntries(MEDIA_KINDS.map((kind) => [kind, { allowed: true }])), mediaPass: world.mediaPass,
      });
    }
    if (request.method !== "POST") return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    const send = (message: Json) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...message }));
    };
    if (method === "initialize") {
      return send({ result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "live", version: "1" } } });
    }
    if (method !== "tools/call") return send({ error: { code: -32601, message: "Method not found" } });
    world.calls.push(params);
    const planned = world.next[0]?.tool === params.name ? world.next.shift() : undefined;
    if (planned?.what === "before") planned.then?.();
    const value = answer(params.name, params.arguments ?? {});
    if (planned?.what === "lose-answer") return void request.socket.destroy();
    const shown = planned?.what === "pending" ? { outcome: { status: "pending", code: "http-503", reason: "Pass retry to shared_retry.", retry: "eyJ.retry" } } : value;
    send({ result: { content: [{ type: "text", text: JSON.stringify(shown) }], ...(shown.ok === false ? { isError: true } : { structuredContent: shown }) } });
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return Object.assign(world, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  });
}
