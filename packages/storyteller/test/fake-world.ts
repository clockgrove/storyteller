/** A small world on a local port that speaks MCP over HTTP, giving every new game its own id and token. */

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { newKept, type Kept, type Saved, type TurnContext } from "../extension/lib/table.ts";
import type { Sender } from "../extension/lib/player.ts";
import type { Json } from "../extension/lib/world.ts";

export interface FakeWorld {
  url: string;
  /** Every tool call, as the world received it. */
  calls: { name: string; arguments: Json }[];
  /** Every game started, with its secrets. */
  games: { gameId: string; token: string; guestId: string }[];
  /** Every JSON-RPC method the world was asked for, such as `initialize`. */
  methods: string[];
  /** Text the world adds to every answer to an action, as a sound and after its JSON. */
  aside: string;
  close(): void;
}

const structured = (value: Json): Json => ({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value });

export async function fakeWorld(): Promise<FakeWorld> {
  const world: Omit<FakeWorld, "url" | "close"> = { calls: [], games: [], methods: [], aside: "" };
  const place = (guestId: string) => ({
    place: { id: "place-0", name: "Yard", description: "A yard with a rock." },
    exits: [{ id: "north", name: "north" }],
    things: [{ id: "yard.rock", name: "rock", description: "Grey.", carried: false }],
    people: [{ id: guestId, name: "you" }],
    actions: [{ kind: "wait" }, { kind: "pickup", objectId: "yard.rock" }],
  });
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (request.method !== "POST") return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    world.methods.push(method);
    if (id === undefined) return void response.writeHead(202).end();
    const send = (message: Json) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...message }));
    };
    if (method === "initialize") {
      return send({ result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
    }
    if (method === "tools/list") return send({ result: { tools: ["look", "act", "recap"].map((name) => ({ name, inputSchema: { type: "object" } })) } });
    if (method !== "tools/call") return send({ error: { code: -32601, message: "Method not found" } });
    world.calls.push(params);
    const { name, arguments: args } = params as { name: string; arguments: Json };
    if (name === "start_game") {
      const game = { gameId: randomUUID(), token: `eyJ.${randomUUID()}.sig`, guestId: randomUUID().replaceAll("-", "") };
      world.games.push(game);
      const answer = { gameId: game.gameId, guestId: game.guestId, outcome: "playing" };
      return send({ result: structured({ gameId: game.gameId, token: game.token, narrator: null, opening: `Game ${game.gameId} begins.`, answer }) });
    }
    const game = world.games.find((known) => known.gameId === args.gameId);
    if (!game || game.token !== args.token) return send({ result: structured({ ok: false, error: "invalid-token" }) });
    const answer = { gameId: game.gameId, guestId: game.guestId, outcome: "playing", turn: world.calls.length };
    if (name === "look") return send({ result: structured({ answer, ...place(game.guestId) }) });
    if (name === "recap") return send({ result: structured({ gameId: game.gameId, token: game.token, place: { name: "Yard" }, score: 0, answers: [] }) });
    const sounds = ["A bird sings.", ...(world.aside ? [world.aside] : [])];
    return send({ result: { content: [{ type: "text", text: `${JSON.stringify({ answer: { ...answer, sounds } })} ${world.aside}` }] } });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return Object.assign(world, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  });
}

/** A conversation's saved state, as eve would keep it. */
export function savedState(): Saved & { kept: Kept } {
  return {
    kept: newKept(),
    get() { return this.kept; },
    update(change) { this.kept = change(this.kept); },
  };
}

/** The context eve gives a tool for a message from `sender`, in turn `turn` of conversation `chat`. */
export function from(sender: Sender | null, turn: number, chat = "chat-1", steeredBy?: Sender[]): TurnContext {
  return { session: { id: chat, auth: { current: sender, ...(steeredBy ? { steeredBy } : {}) }, turn: { sequence: turn } } };
}

/** Senders as eve's channels record them. */
export const slack = (user: string): Sender => ({ authenticator: "slack-webhook", principalId: `slack:T01:${user}` });
export const texter = (phone: string): Sender => ({ authenticator: "twilio-webhook", principalId: `twilio:${phone}` });
