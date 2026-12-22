/** Calls one world's MCP tools over HTTP. Knows nothing about eve or games. */

export type Json = Record<string, unknown>;

/** `reached` is false when nobody can say whether the world handled the call. */
export type WorldReply = { reached: true; value: Json } | { reached: false };

const TIMEOUT_MS = 20_000;

async function rpc(url: string, method: string, params: Json, signal?: AbortSignal): Promise<Json | undefined> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await response.text();
    // A server may answer as one event-stream message instead of plain JSON.
    const text = response.headers.get("content-type")?.includes("text/event-stream")
      ? body.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join("")
      : body;
    const message: unknown = JSON.parse(text);
    return isJson(message) && response.status < 500 ? message : undefined;
  } catch {
    // The error is dropped on purpose: it can quote the request, which holds the game's token.
    return undefined;
  }
}

export async function callTool(url: string, name: string, args: Json, signal?: AbortSignal): Promise<WorldReply> {
  const message = await rpc(url, "tools/call", { name, arguments: args }, signal);
  if (!message) return { reached: false };
  if (!isJson(message.result)) return { reached: true, value: { ok: false, error: "world-refused-call" } };
  const value = readAnswer(message.result);
  return typeof value.status === "number" && value.status >= 500 ? { reached: false } : { reached: true, value };
}

/** Tool names the world offers, or undefined when it can't be reached. */
export async function listTools(url: string): Promise<string[] | undefined> {
  const message = await rpc(url, "tools/list", {});
  const tools = isJson(message?.result) ? message.result.tools : undefined;
  return Array.isArray(tools) ? tools.filter(isJson).map((tool) => String(tool.name)) : undefined;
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
