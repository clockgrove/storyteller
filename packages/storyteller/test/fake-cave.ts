/**
 * A cave for two over MCP, answering as Clockgrove does for a game with two visitors: each has their own token,
 * feed and journal, at their own positions. The shapes are those the engine's own two-guest test records
 * (apps/runtime/test/guest-together.journey.test.ts in clockgrove/clockgrove).
 *
 * A hum fills the hut and the way down to the stairs. A light in the hut stops it. Only then does the stone at
 * the stairs come loose, and taking it wins.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { prepared, forms, UNPAINTED } from "./world-media.ts";
import { MEDIA_KINDS, MEDIA_REFUSAL_SENTENCES } from "@clockgrove/client";

import type { Json } from "../extension/lib/world.ts";
import type { FakeFiles } from "./fake-files.ts";

export interface Visitor { token: string; guestId: string; ordinal: number; name: string; place: string; journal: Json[]; turn: number }
interface Game { gameId: string; visitors: Visitor[]; invitations: Set<string>; lit: boolean; stone: Visitor | null; outcome: "playing" | "won" }

export interface FakeCave {
  url: string;
  calls: { name: string; arguments: Json }[];
  games: Game[];
  /** The next answer to this tool is lost on its way, after the world has done its part. */
  lose: string | null;
  /** How many times to report the next act as still underway before returning its answer. */
  pendingReplies?: number;
  /** Private settings, or a refusal. This cave has no shared guests. */
  media: { worldId?: string; forms?: string[]; refused: Record<string, string> } | null;
  settingsStatus?: number;
  mediaRequests: string[];
  turns: { form: string }[];
  failures: Record<string, number>;
  painting: Promise<void>;
  paintingContent?: unknown[];
  onRadio?: () => void;
  /** Paintings fail their check. */
  unpainted?: boolean;
  noDrawing?: boolean;
  redirect?: string;
  /** What players bring, or null in a world with no tools for it. */
  files: FakeFiles | null;
  inventoryOnly?: boolean;
  resident?: Json;
  close(): void;
}

const WAYS: Record<string, Record<string, string>> = {
  hut: { mouth: "mouth" }, mouth: { hut: "hut", stairs: "stairs" }, stairs: { mouth: "mouth" },
};
const LOOKS: Record<string, string> = { hut: "A hut with a cold hearth.", mouth: "Wind at the cave mouth.", stairs: "Wet steps going down." };

export async function fakeCave(maximum = 2): Promise<FakeCave> {
  const cave: Omit<FakeCave, "url" | "close"> = { calls: [], games: [], lose: null, media: null, mediaRequests: [], turns: [], failures: {}, painting: Promise.resolve(), files: null };
  const person = ({ ordinal, name }: Visitor) => ({ id: `visitor-person-${ordinal}`, name, kind: "visitor" });
  const write = (visitor: Visitor, entry: Json, cause?: number) => {
    const position = visitor.journal.length + 1;
    visitor.journal.push({ position, ...entry, ...(entry.kind === "started" || entry.kind === "joined" || entry.kind === "action" ? {} : { cause: cause ?? position }) });
    return position;
  };
  const near = (game: Game, visitor: Visitor) => game.visitors.filter((other) => other !== visitor && other.place === visitor.place);
  const see = (game: Game, visitor: Visitor, perception: Json) => {
    for (const other of near(game, visitor)) write(other, { kind: "perception", perception });
  };
  const answer = (game: Game, visitor: Visitor, more: Json = {}): Json => ({
    gameId: game.gameId, guestId: visitor.guestId, turn: visitor.turn, outcome: game.outcome, score: game.lit ? 1 : 0, maximumScore: 1,
    sounds: game.lit ? [] : ["A low hum."], people: near(game, visitor).map(person), light: "daylight", inventory: game.stone === visitor ? [{ id: "cave.stone", name: "stone", description: "Smooth and pale." }] : [], ...cave.files?.carried(visitor),
    look: {
      ok: true, spaceId: `cave.${visitor.place}`, name: visitor.place, description: LOOKS[visitor.place],
      exits: Object.entries(WAYS[visitor.place]!).map(([name, to]) => ({ name, to: `cave.${to}`, destination: to })),
      entities: visitor.place === "hut" ? [{ id: "cave.lantern", name: "lantern", description: "Tin.", lit: game.lit }]
        : visitor.place === "stairs" && !game.stone ? [{ id: "cave.stone", name: "stone", description: "Smooth and pale." }] : cave.files?.lying(visitor) ?? [],
    }, ...more,
  });
  const look = (game: Game, visitor: Visitor): Json => ({
    answer: answer(game, visitor), place: { id: `cave.${visitor.place}`, name: visitor.place, description: LOOKS[visitor.place] },
    exits: Object.keys(WAYS[visitor.place]!).map((name) => ({ id: name, name })),
    people: near(game, visitor).map(person),
    things: cave.files?.things(visitor) ?? (visitor.place === "hut" ? [{ id: "cave.lantern", name: "lantern", description: "Tin.", carried: false, lit: game.lit }]
      : visitor.place === "stairs" && !game.stone ? [{ id: "cave.stone", name: "stone", description: "Smooth and pale.", carried: false }] : []),
    actions: [...cave.files?.actions(visitor) ?? [], ...Object.keys(WAYS[visitor.place]!).map((exit) => ({ kind: "move", exit })), ...(visitor.place === "hut" ? [{ kind: "light", target: "cave.lantern" }] : [])],
  });
  const enter = (game: Game, name: unknown): Visitor => {
    const ordinal = game.visitors.length + 1;
    const visitor: Visitor = { token: `eyJ.${randomUUID()}.sig`, guestId: randomBytes(32).toString("hex"), ordinal, name: typeof name === "string" ? name : `Visitor ${ordinal}`, place: "hut", journal: [], turn: 0 };
    game.visitors.push(visitor);
    write(visitor, { kind: ordinal === 1 ? "started" : "joined", guestId: visitor.guestId, name, place: "hut" });
    see(game, visitor, { kind: "arrived", person: person(visitor) });
    return visitor;
  };
  const seated = (game: Game, visitor: Visitor): Json => ({ gameId: game.gameId, token: visitor.token, narrator: null, opening: "Something hums under the hill.", goal: "Bring up the stone.", answer: answer(game, visitor) });
  const act = (game: Game, visitor: Visitor, action: Json): Json => {
    visitor.turn++;
    const refuse = (reason: string) => answer(game, visitor, { refusal: { code: "no", reason } });
    const brought = cave.files?.act(visitor, action);
    if (brought) {
      if (typeof brought.refusal === "string") return refuse(brought.refusal);
      if (brought.seen) see(game, visitor, { kind: "media", person: person(visitor), ...(brought.seen as Json), text: `${visitor.name} ${brought.did}.` });
      return answer(game, visitor, brought.answer as Json);
    }
    if (action.kind === "attempt" && action.text === "listen") return answer(game, visitor, { text: "A low hum comes from under the hill." });
    if (action.kind === "move") {
      const to = WAYS[visitor.place]![String(action.exit)];
      if (!to) return refuse("There is no way there.");
      see(game, visitor, { kind: "left", person: person(visitor) });
      visitor.place = to;
      write(visitor, { kind: "action", action, place: to });
      see(game, visitor, { kind: "arrived", person: person(visitor) });
      return answer(game, visitor);
    }
    if (action.kind === "say") {
      const mine = write(visitor, { kind: "action", action, place: visitor.place });
      write(visitor, { kind: "perception", perception: { kind: "speech", speaker: { id: "you", name: "you" }, text: action.text } }, mine);
      see(game, visitor, { kind: "speech", speaker: person(visitor), text: action.text });
      return answer(game, visitor);
    }
    if (action.kind === "light" && visitor.place === "hut" && !game.lit) {
      game.lit = true;
      const mine = write(visitor, { kind: "action", action, place: "hut" });
      write(visitor, { kind: "hearing", text: "The hum stops.", change: "sound-stopped" }, mine);
      see(game, visitor, { kind: "act", person: person(visitor), text: `${visitor.name} lit the lantern.` });
      for (const other of game.visitors) if (other !== visitor) write(other, { kind: "hearing", text: "The hum stops.", change: "sound-stopped" });
      return answer(game, visitor, { changes: [{ kind: "sound-stopped", text: "The hum stops.", cause: mine }] });
    }
    if (action.kind === "pickup" && visitor.place === "stairs") {
      if (!game.lit) return refuse("The stone trembles with the hum and will not come loose.");
      game.stone = visitor;
      game.outcome = "won";
      const mine = write(visitor, { kind: "action", action, place: "stairs" });
      see(game, visitor, { kind: "act", person: person(visitor), text: `${visitor.name} took the stone.` });
      write(visitor, { kind: "won", text: "You won the game." }, mine);
      for (const other of game.visitors) if (other !== visitor) write(other, { kind: "won", text: `${visitor.name} won the game.` });
      return answer(game, visitor);
    }
    return refuse("Nothing comes of it.");
  };
  const no = (status: number, error: string, reason: string): Json => ({ ok: false, status, error, reason });
  const receipts = new Map<string, Json>();
  const seen = new Map<Visitor, number>();
  let held: { token: unknown; answer: Json } | undefined;
  const play = (name: string, args: Json): Json => {
    const entering = name === "play_start" || name === "play_join";
    const seat = entering ? run(name === "play_start" ? "start_game" : "join_game", {
      invitation: args.invitation, name: name === "play_start" ? "Ada" : "Bo",
    }) : args;
    if (seat.error) return seat;
    const game = cave.games.find(g => g.visitors.some(v => v.token === seat.token));
    if (!game) return no(401, "invalid-token", "Unknown token.");
    const visitor = game.visitors.find(v => v.token === seat.token)!;
    if (name === "play_invite") return run("invite", { token: seat.token, gameId: game.gameId });
    const key = String(args.key);
    let outcome: Json | undefined;
    let media: Json | undefined;
    if (name === "play_act") {
      if (receipts.has(key)) return receipts.get(key)!;
      const action = args.action as Json;
      if (action.kind === "attempt" && action.text === "light lantern" && visitor.place !== "hut") return no(400, "unknown-id", "Not here.");
      const result = act(game, visitor, action.kind === "go" ? { kind: "move", exit: action.exit }
        : action.kind === "attempt" && action.text !== "listen" ? { kind: action.text === "light lantern" ? "light" : "pickup" } : { ...action, kind: action.kind === "carry" ? action.act : action.kind, objectId: action.target ?? action.thingId });
      const opened = result.media as Json | undefined;
      if (opened) media = { kind: opened.medium === "photograph" ? "picture" : "voice", words: opened.words };
      outcome = result.refusal ? { status: "refused", ...result.refusal as Json } : { status: "committed", eventId: opened?.objectId, thingId: result.thingId, text: result.text };
    }
    const latest = visitor.journal.flatMap((entry): Json[] => {
      if (entry.kind === "action") {
        const action = entry.action as Json;
        return [{ text: action.kind === "move" ? "go " + action.exit : action.kind === "pickup" ? "take stone" : "light lantern" }];
      }
      if (entry.text) return [{ text: entry.text }];
      if (!entry.perception) return [];
      const event = entry.perception as Json;
      if (event.kind === "speech") return [{ speech: { ...event, kind: "say" } }];
      return [{ text: event.text ?? (event.person as Json).name + " " + event.kind + "." }];
    });
    if (name === "play_recap") return { latest };
    const items = latest.slice(seen.get(visitor) ?? 0);
    if (cave.lose !== "play_look") seen.set(visitor, latest.length);
    const { place, people, things, exits } = look(game, visitor);
    const response = {
      ...(entering ? { token: visitor.token, personaId: visitor.guestId, world: { worldId: game.gameId } } : {}),
      look: { place, people, ...(cave.resident && { residents: [cave.resident] }),
        things: cave.inventoryOnly ? (things as Json[]).filter(t => !t.carried) : cave.resident ? [...things as Json[], cave.resident] : things, exits,
        inventory: (things as Json[]).filter(t => t.carried).map(t => t.id) }, outcome, items, media,
      may: { act: [...(cave.files?.actions(visitor) ?? []).map(({ kind, objectId }) => ({ kind: kind === "drop" ? "carry" : kind, thingId: objectId })), { kind: "attempt" }, { kind: "say" }, ...Object.keys(WAYS[visitor.place]!).map(exit => ({ kind: "go", exit }))] },
    };
    if (outcome) receipts.set(key, response);
    return response;
  };
  const run = (name: string, args: Json): Json => {
    if (name === "start_game") {
      const game: Game = { gameId: randomUUID(), visitors: [], invitations: new Set(), lit: false, stone: null, outcome: "playing" };
      cave.games.push(game);
      return seated(game, enter(game, args.name));
    }
    if (name === "join_game") {
      const game = cave.games.find(({ invitations }) => invitations.has(String(args.invitation)));
      if (!game) return no(403, "invitation-refused", "This invitation can't be used.");
      if (game.outcome === "won") return no(409, "game-finished", "This game is over.");
      game.invitations.delete(String(args.invitation));
      return seated(game, enter(game, args.name));
    }
    const game = cave.games.find(({ gameId }) => gameId === args.gameId);
    const visitor = game?.visitors.find(({ token }) => token === args.token);
    if (!game || !visitor) return no(401, "invalid-token", "Unknown token.");
    switch (name) {
      case "invite": {
        if (maximum === 1) return no(409, "single-visitor", "This game is for one visitor.");
        if (visitor.ordinal !== 1) return no(403, "not-starter", "Only the visitor who leads the game may invite.");
        if (game.visitors.length >= maximum) return no(409, "game-full", "The game is full.");
        const invitation = randomBytes(32).toString("base64url");
        game.invitations.add(invitation);
        return { invitation, expiresAt: new Date(Date.now() + 86_400_000).toISOString() };
      }
      case "look": return look(game, visitor);
      case "act": return act(game, visitor, args.action as Json);
      case "wait_for_perceptions": return {
        perceptions: visitor.journal.filter(({ position, kind }) => Number(position) > Number(args.after ?? 0) && ["perception", "hearing", "won"].includes(String(kind)))
          .map(({ position, cause, kind, perception, text }) => ({ position, cause, perception: perception ?? { kind: kind === "won" ? "won" : "heard", text } })),
      };
      case "recap": return { gameId: game.gameId, place: { name: visitor.place }, carried: [], score: game.lit ? 1 : 0, maximumScore: 1, goal: "Bring up the stone.", answers: visitor.journal };
    }
    return no(404, "unknown-tool", "No such tool.");
  };
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const body = bytes.toString("utf8");
    if (request.url!.startsWith("/v1/")) {
      const game = cave.games.find(g => g.visitors.some(({ token }) => request.headers.authorization === `Bearer ${token}`));
      const visitor = game?.visitors.find(({ token }) => request.headers.authorization === `Bearer ${token}`);
      const send = (status: number, value: Json) => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (!game || !visitor) return send(401, { error: "invalid-token" });
      const scope = { tenantId: "tenant", worldId: game.gameId, timelineId: "timeline", spaceId: "space" };
      if (request.url === "/v1/guests/guest") return send(200, { scope: { ...scope, worldId: cave.media?.worldId ?? scope.worldId } });
      const route = request.url!.split("?")[0]!.slice("/v1/runtime/".length);
      if (route === "media/file" && cave.redirect) return void response.writeHead(307, { location: cave.redirect }).end();
      const query = new URL(request.url!, "http://cave").searchParams;
      const data = route === "media/send" ? Object.fromEntries(query) : JSON.parse(body);
      if (route === "visitors/turn") {
        const { scope: given, presents, turnMedia, ...extra } = data;
        if (request.method !== "POST" || presents !== "both" || given?.version !== 1 || Object.keys(extra).length ||
          Object.entries(scope).some(([key, value]) => given[key] !== value)) return send(400, { error: "invalid" });
        if (turnMedia === "available") {
          cave.mediaRequests.push(game.gameId);
          if (cave.settingsStatus) return send(cave.settingsStatus, { error: "not-now" });
          if (!cave.media) return send(403, { error: "media-refused" });
          return send(200, { version: 1, available: cave.media.forms ?? forms, content: [] });
        }
        const current = answer(game, visitor);
        cave.turns.push({ form: turnMedia });
        if (cave.redirect) return void response.writeHead(307, { location: cave.redirect }).end();
        if (turnMedia === "painting") {
          await cave.painting;
          if (cave.paintingContent) return send(200, { version: 1, answer: current, content: cave.paintingContent });
        }
        if (turnMedia === "pictures" && cave.noDrawing) return send(200, { version: 1, answer: current, content: [] });
        const status = cave.failures[turnMedia];
        if (status) return send(status, { error: "unavailable", reason: turnMedia === "radio" ? cave.media?.refused.voice : undefined });
        return send(200, { version: 1, answer: current, content: turnMedia === "painting" && cave.unpainted ? UNPAINTED : prepared(turnMedia, current) });
      }
      for (const [key, value] of Object.entries(scope)) {
        if (data[key] !== value) return send(403, { error: "wrong-scope" });
        delete data[key];
      }
      if (route === "settings") {
        if (!cave.media) return send(403, { error: "media-refused" });
        const { version, presents, forms, ...extra } = data;
        if (request.method !== "POST" || version !== 1 || presents !== "both" || JSON.stringify(forms) !== '["descriptions"]' || Object.keys(extra).length) {
          return send(400, { error: "invalid" });
        }
        const { refused } = cave.media;
        const media = Object.fromEntries(MEDIA_KINDS.map((kind) => [kind, refused[kind] ? { allowed: false, reason: refused[kind] } : { allowed: true }]));
        return send(200, {
          version, ...scope, worldId: cave.media.worldId ?? scope.worldId, forms, media,
          privacyCeiling: { version: 1, allowedCategories: [] },
          safety: { rules: [], freeText: { status: "allowed" } },
        });
      }
      const found = !cave.files || !visitor ? { status: 404, body: { error: cave.files ? "unknown-game" : "unknown-route" } }
        : cave.files.route(route, visitor, new URL(request.url!, "http://cave").searchParams, bytes);
      if (!found) return void request.socket.destroy();
      if (found.file) return void response.writeHead(200, { "content-type": found.type! }).end(found.file);
      return void response.writeHead(found.status, { "content-type": "application/json" }).end(JSON.stringify(found.body));
    }
    if (request.method !== "POST") return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    const send = (message: Json) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...message }));
    };
    if (method === "initialize") return send({ result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "cave", version: "1" } } });
    if (method === "tools/list") return send({ result: { tools: ["play_look", "play_act", "play_recap", ...(cave.files ? ["play_media"] : [])].map((name) => ({ name, inputSchema: { type: "object" } })) } });
    if (method !== "tools/call") return send({ error: { code: -32601, message: "Method not found" } });
    cave.calls.push(params);
    const act = params.name === "play_act";
    const { token, retry } = params.arguments;
    let value = act && retry === "held" && held && held.token === token ? held.answer
      : params.name.startsWith("play_") ? play(params.name, params.arguments) : no(404, "unknown-tool", "Guest play only.");
    if (act && cave.pendingReplies) {
      cave.pendingReplies--;
      held = { token, answer: value };
      value = { outcome: { status: "pending", retry: "held" } };
    }
    if (cave.lose === params.name) {
      cave.lose = null;
      return void request.socket.destroy();
    }
    const content: unknown[] = [{ type: "text", text: JSON.stringify(value) }];
    if (params.name === "play_act" && params.arguments.turnMedia === "radio" && params.arguments.presents === "sound"
      && (value.outcome as Json)?.status === "committed" && cave.media) {
      const reason = cave.media.refused.voice as keyof typeof MEDIA_REFUSAL_SENTENCES;
      if (reason) content.push({ type: "text", text: "Radio play unavailable. " + MEDIA_REFUSAL_SENTENCES[reason] });
      else if ((cave.media.forms ?? forms).includes("radio") && !cave.failures.radio) {
        cave.onRadio?.();
        const place = (value.look as Json).place as Json;
        const [caption, audio] = prepared("radio", { look: place });
        content.push({ type: "text", text: "Clip transcript: " + (caption as Json).text }, audio);
      }
    }
    send({ result: { content, ...(value.ok === false ? { isError: true } : {}) } });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return Object.assign(cave, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  });
}
