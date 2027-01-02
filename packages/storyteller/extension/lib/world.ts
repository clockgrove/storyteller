/** Calls one world's MCP tools over HTTP with the official client. Knows nothing about eve or games. */

import { Client, ProtocolError, SdkErrorCode, SdkHttpError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { livingRefusalCodes } from "@clockgrove/client";

export type Json = Record<string, unknown>;

/** `reached` is false when nobody can say whether the world handled the call. `value` is what a failing world still said. */
export type WorldReply = { reached: true; value: Json } | { reached: false; value?: Json };

const TIMEOUT_MS = 20_000;
// A world can hold a turn for 40 seconds before sending its answer.
const GUEST_TIMEOUT_MS = 45_000;
const START_TIMEOUT_MS = 60_000;

/** One connection to each world. It holds no game: every call carries its own game and token. */
const clients = new Map<string, Promise<Client>>();

function connect(url: string): Promise<Client> {
  const known = clients.get(url);
  if (known) return known;
  // Worlds speak the version without a session, or an older one with a handshake.
  const client = new Client({ name: "storyteller", version: "0.1.0" }, { versionNegotiation: { mode: "auto" } });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { redirect: "error" },
    reconnectionOptions: { initialReconnectionDelay: 0, maxReconnectionDelay: 0, reconnectionDelayGrowFactor: 1, maxRetries: 0 },
  });
  const connected = client.connect(transport, { timeout: TIMEOUT_MS }).then(() => client);
  clients.set(url, connected);
  return connected;
}

type Failure = { reason: string; retry?: "repeatable" | "keyed" | "any" };

const unsent = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EAI_FAIL"]);
const network = new Set(["ECONNRESET", "ECONNABORTED", "EPIPE", "UND_ERR_SOCKET", "ENETRESET", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "EHOSTDOWN"]);
const timeouts = new Set(["ETIMEDOUT", "ESOCKETTIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

// The SDK can wrap a fetch error, which in turn wraps a socket error. Never print
// a message, cause or arbitrary code: any of them could quote the request.
function failure(error: unknown, signal?: AbortSignal): Failure {
  let fetchFailed = false;
  for (let depth = 0; depth < 6 && isJson(error); depth++) {
    const code = typeof error.code === "string" ? error.code : "";
    // The SDK also reports caller cancellation as RequestTimeout.
    if (code === SdkErrorCode.RequestTimeout && signal?.aborted) return { reason: "aborted" };
    if (code === SdkErrorCode.RequestTimeout || error.name === "TimeoutError") return { reason: "timeout", retry: "keyed" };
    if (timeouts.has(code)) return { reason: `timeout network=${code}`, retry: "keyed" };
    if (error.name === "AbortError") return { reason: "aborted" };
    if (error instanceof SdkHttpError && error.status !== undefined) {
      const status = error.status;
      return status >= 500 && status < 600 ? { reason: `http=${status}`, retry: "repeatable" } : { reason: `http=${status}` };
    }
    if (error instanceof ProtocolError) return { reason: "protocol" };
    if (error instanceof TypeError && (error.message === "fetch failed" || error.message === "Failed to fetch")) fetchFailed = true;
    if (unsent.has(code)) return { reason: `network=${code}`, retry: "any" };
    if (network.has(code)) return { reason: `network=${code}`, retry: "repeatable" };
    error = error.cause;
  }
  return fetchFailed ? { reason: "network=unknown", retry: "repeatable" } : { reason: "unexpected-error" };
}

type Operation = typeof guestTools[number] | "unknown" | "connect" | "listTools" | "events/subscribe";

function logFailure(name: Operation, started: number, problem: Failure) {
  console.error(`World call failed tool=${name} elapsedMs=${Math.round(performance.now() - started)} ${problem.reason}`);
}

export async function once<T>(
  url: string,
  ask: (client: Client, timeout: { timeout: number }) => Promise<T>,
  name: Operation = "connect",
  signal?: AbortSignal,
): Promise<{ answer: T } | { refused: boolean; problem: Failure }> {
  const started = performance.now();
  let connected: Promise<Client> | undefined;
  try {
    connected = connect(url);
    return { answer: await ask(await connected, { timeout: TIMEOUT_MS }) };
  } catch (error) {
    const problem = failure(error, signal);
    logFailure(name, started, problem);
    const refused = error instanceof ProtocolError || (error instanceof SdkHttpError && (error.status ?? 500) < 500);
    // The next call connects afresh. Other games may still be waiting on this client.
    if (!refused && clients.get(url) === connected) clients.delete(url);
    return { refused, problem };
  }
}

/** All MCP calls made during play, including subscriptions requested by town guests. */
export const guestTools = [
  "news", "play_act", "play_games", "play_hint", "play_invite", "play_join", "play_leave",
  "play_look", "play_recap", "play_start", "play_undo", "play_view_perceptions", "play_why",
] as const;

export function callGuest(url: string, name: typeof guestTools[number], args: Json, signal?: AbortSignal, attempts?: { remaining: number }): Promise<WorldReply> {
  if (!guestTools.includes(name)) throw new Error("Unknown guest tool");
  return callTool(url, name, args, signal, attempts);
}

const worldCodes = new Set<string>([
  ...livingRefusalCodes,
  "internal", "internal-error", "server-error", "world-unavailable",
  "game-finished", "single-visitor", "game-full", "rate-limited", "forbidden",
  "unauthorized", "not-found", "bad-request", "conflict", "invalid-request", "invalid-params", "unknown-tool",
]);

function replyFailure(name: string, args: Json, value: Json, isError: boolean): Failure | undefined {
  const status = typeof value.status === "number" && Number.isInteger(value.status) && value.status >= 100 && value.status < 600 ? value.status : undefined;
  // A keyed start first asks for the token that startPrivate will send back.
  if (name === "play_start" && textField(args.key) && !args.token &&
      status === 409 && value.error === "token-needed" && textField(value.token)) return;
  if (isError || value.ok === false || value.error || (status && status >= 400)) {
    const code = value.code ?? value.error;
    const safe = typeof code === "string" && (worldCodes.has(code) || /^http-[45]\d\d$/.test(code)) ? code : "unknown";
    const reason = `world status=${status ?? "unknown"} code=${safe}`;
    return status && status >= 500 && safe !== "timeout" ? { reason, retry: "repeatable" } : { reason };
  }
  if (["play_look", "play_start", "play_join"].includes(name) && !isJson(value.look)) return { reason: "missing=look" };
  if (name === "play_start" || name === "play_join") {
    if ((name === "play_start" || !args.token) && !textField(value.token)) return { reason: "missing=token" };
    if ((name === "play_start" || args.invitation) && !(isJson(value.world) && textField(value.world.worldId))) return { reason: "missing=world" };
  }
  if (["play_act", "play_leave", "play_undo"].includes(name) && !isJson(value.outcome)) return { reason: "missing=outcome" };
  if (name === "play_invite" && typeof value.invitation !== "string") return { reason: "missing=invitation" };
  if (name === "play_games" && !Array.isArray(value.playing)) return { reason: "missing=playing" };
  if (name === "play_recap" && !Array.isArray(value.latest)) return { reason: "missing=latest" };
  if (name === "news" && typeof value.on !== "boolean") return { reason: "missing=on" };
  if (!Object.keys(value).length) return { reason: "missing=answer" };
}

function textField(value: unknown) {
  return typeof value === "string" && value !== "";
}

export async function callTool(url: string, name: string, args: Json, signal?: AbortSignal, attempts = { remaining: 2 }): Promise<WorldReply> {
  const tool = guestTools.find(tool => tool === name) ?? "unknown";
  const keyedMove = (name === "play_act" || name === "play_undo") && textField(args.key);
  let uncertainMove = false;
  while (attempts.remaining > 0) {
    attempts.remaining--;
    const started = performance.now();
    const reply = await once(url, (client, timeout) => client.callTool({ name, arguments: args }, {
      timeout: name === "play_start" ? START_TIMEOUT_MS : tool === "unknown" ? timeout.timeout : GUEST_TIMEOUT_MS, ...(signal ? { signal } : {}),
    }), tool, signal);
    let problem: Failure | undefined;
    let result: WorldReply;
    if ("problem" in reply) {
      problem = reply.problem;
      result = reply.refused ? { reached: true, value: { ok: false, error: "world-refused-call" } } : { reached: false };
    } else {
      const value = readAnswer(reply.answer as Json);
      // The last audio block is the radio play. An opened recording can precede it.
      if (name === "play_act" && args.turnMedia === "radio" && !value.clip) {
        const blocks = reply.answer.content;
        const last = blocks.at(-1);
        const caption = blocks.at(-2);
        if (last?.type === "audio" && caption?.type === "text" && caption.text.startsWith("Clip transcript: ")) {
          value.radio = { audio: { mimeType: last.mimeType, data: last.data }, words: caption.text };
        }
      }
      problem = replyFailure(name, args, value, reply.answer.isError === true);
      if (problem) logFailure(tool, started, problem);
      // The world stores these refusals under the move key, so replay settles the outcome.
      if (uncertainMove && value.ok === false && (value.status === 400 || value.status === 422)) {
        return { reached: true, value };
      }
      result = typeof value.status === "number" && value.status >= 500 ? { reached: false, value } : { reached: true, value };
    }
    if (uncertainMove && problem) return { reached: false };
    const replayMove = keyedMove && (problem?.retry === "repeatable" || problem?.retry === "keyed");
    const retry = problem?.retry === "any" || replayMove || (problem?.retry === "repeatable" && name === "play_look");
    if (!retry || !attempts.remaining || signal?.aborted) return result;
    uncertainMove = replayMove;
  }
  return { reached: false };
}

/** Tool names the world offers, or undefined when it can't be reached. */
export async function listTools(url: string): Promise<string[] | undefined> {
  const reply = await once(url, (client, timeout) => client.listTools(undefined, timeout), "listTools");
  return "answer" in reply ? reply.answer.tools.map((tool) => tool.name) : undefined;
}

/**
 * The world's own rules for whoever tells it, exactly as its server gives them when it connects. Null when it
 * gives none, and undefined when it can't be reached.
 */
export async function worldRules(url: string): Promise<string | null | undefined> {
  const reply = await once(url, async (client) => client.getInstructions());
  if (!("answer" in reply)) return undefined;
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
