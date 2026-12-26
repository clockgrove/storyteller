/** Calls one world's MCP tools over HTTP with the official client. Knows nothing about eve or games. */

import { Client, ProtocolError, SdkHttpError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { EVENTS_SUBSCRIBE_METHOD, EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { z } from "zod";

export type Json = Record<string, unknown>;

/** `reached` is false when nobody can say whether the world handled the call. `value` is what a failing world still said. */
export type WorldReply = { reached: true; value: Json } | { reached: false; value?: Json };

const TIMEOUT_MS = 20_000;

/** One connection to each world. It holds no game: every call carries its own game and token. */
const clients = new Map<string, Promise<Client>>();

function connect(url: string): Promise<Client> {
  const known = clients.get(url);
  if (known) return known;
  // Worlds speak the version without a session, or an older one with a handshake.
  const client = new Client({ name: "storyteller", version: "0.1.0" }, { extensions: [new EventsClientExtension()], versionNegotiation: { mode: "auto" } });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { redirect: "error" },
    reconnectionOptions: { initialReconnectionDelay: 0, maxReconnectionDelay: 0, reconnectionDelayGrowFactor: 1, maxRetries: 0 },
  });
  const connected = client.connect(transport, { timeout: TIMEOUT_MS }).then(() => client);
  clients.set(url, connected);
  return connected;
}

/** Asks once and never again: a second try could do an action twice. */
async function once<T>(url: string, ask: (client: Client, timeout: { timeout: number }) => Promise<T>): Promise<{ answer: T } | { refused: true } | undefined> {
  const connected = connect(url);
  try {
    return { answer: await ask(await connected, { timeout: TIMEOUT_MS }) };
  } catch (error) {
    // The error itself is dropped on purpose: it can quote the request, which holds the game's token.
    if (error instanceof ProtocolError || (error instanceof SdkHttpError && (error.status ?? 500) < 500)) return { refused: true };
    // The next call connects afresh. This client is not closed, since other games may be waiting on it.
    if (clients.get(url) === connected) clients.delete(url);
    return undefined;
  }
}

export async function callTool(url: string, name: string, args: Json, signal?: AbortSignal): Promise<WorldReply> {
  const reply = await once(url, (client, timeout) => client.callTool({ name, arguments: args }, { ...timeout, ...(signal ? { signal } : {}) }));
  if (!reply) return { reached: false };
  if ("refused" in reply) return { reached: true, value: { ok: false, error: "world-refused-call" } };
  const value = readAnswer(reply.answer as Json);
  return typeof value.status === "number" && value.status >= 500 ? { reached: false, value } : { reached: true, value };
}

/** Tool names the world offers, or undefined when it can't be reached. */
export async function listTools(url: string): Promise<string[] | undefined> {
  const reply = await once(url, (client, timeout) => client.listTools(undefined, timeout));
  return reply && "answer" in reply ? reply.answer.tools.map((tool) => tool.name) : undefined;
}

/**
 * The world's own rules for whoever tells it, exactly as its server gives them when it connects. Null when it
 * gives none, and undefined when it can't be reached.
 */
export async function worldRules(url: string): Promise<string | null | undefined> {
  const reply = await once(url, async (client) => client.getInstructions());
  if (!reply || !("answer" in reply)) return undefined;
  return reply.answer?.trim() ? reply.answer : null;
}

/**
 * What the storyteller is told of the world's rules: them as the world gives them, nothing when it gives none, and
 * that they could not be read when the world can't be reached, so a turn told without them says so.
 */
export function rulesInstructions(given: string | null | undefined): string | null {
  if (given === null) return null;
  if (given === undefined) return "The world's own rules for storytellers could not be read this turn: the world could not be reached.";
  return `The world's own rules for storytellers, as it gives them:\n\n${given}`;
}

/**
 * Reads the world's answer. Text that isn't JSON, such as "You have won." after the
 * answer, is kept as `message`.
 */
export function readAnswer(result: Json): Json {
  const texts = (Array.isArray(result.content) ? result.content : [])
    .filter(isJson)
    .map((block) => block.text)
    .filter((text): text is string => typeof text === "string");
  let answer: Json | undefined = isJson(result.structuredContent) ? result.structuredContent : undefined;
  const messages: string[] = [];
  for (const text of texts) {
    const [json, rest] = splitJson(text);
    if (json) answer ??= json;
    if (rest) messages.push(rest);
  }
  return messages.length > 0 ? { ...answer, message: messages.join("\n") } : (answer ?? {});
}

/** Splits text into a leading JSON object, if there is one, and the words after it. */
function splitJson(text: string): [Json | undefined, string] {
  if (!text.trimStart().startsWith("{")) return [undefined, text.trim()];
  for (let end = text.lastIndexOf("}"); end > 0; end = text.lastIndexOf("}", end - 1)) {
    try {
      const value: unknown = JSON.parse(text.slice(0, end + 1));
      if (isJson(value)) return [value, text.slice(end + 1).trim()];
    } catch {
      // Not the closing brace of the object; try the one before it.
    }
  }
  return [undefined, text.trim()];
}

export function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The world keeps this address for the life of the game. No client refresh or polling loop. */
export async function subscribeNews(url: string, token: string, address: string, secret: string): Promise<string | undefined> {
  const reply = await once(url, (client, timeout) => client.request({
    method: EVENTS_SUBSCRIBE_METHOD,
    params: { name: "visitor.news", arguments: { token }, delivery: { mode: "webhook", url: address, secret } },
  }, z.object({ id: z.string().min(1) }), timeout));
  return reply && "answer" in reply ? reply.answer.id : undefined;
}
