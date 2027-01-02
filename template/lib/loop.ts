import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { gateway, wrapLanguageModel } from "ai";
import type { EveLanguageModel } from "eve";
import { defaultCoreHarness, defineHarness } from "eve/experimental/harness";

import { limits } from "./spend.ts";

/** A reply takes two model calls or more. When one has not begun by now, another model joins it. */
const SLOW_MS = 4_000;
const BACKUP = "openai/gpt-6-luna";
/** Slow spells last, so after one the backup goes first for a while and the player waits only once. */
const SPELL_MS = 5 * 60_000;
let slowUntil = 0;

type Model = ReturnType<typeof wrapLanguageModel>;
type Options = Parameters<Model["doStream"]>[0];
type Response = Awaited<ReturnType<Model["doStream"]>>;
type Part = Response["stream"] extends ReadableStream<infer P> ? P : never;

// Eve 1.29.0 exposes only a snapshot in the call hook. Use its own dev transport
// so /login selects the credentials and team for both gateway IDs.
function model(id: string, configured?: string | EveLanguageModel) {
  if (typeof configured === "object" && configured.modelId === id) {
    return wrapLanguageModel({ model: configured as Model, middleware: {} });
  }
  if (process.env.EVE_DEV === "1") {
    const load = createRequire(import.meta.url);
    const root = dirname(load.resolve("eve/package.json"));
    const local = load(join(root, "dist/src/models/auth/transport.js")).localGatewayModel(id);
    if (local) return wrapLanguageModel({ model: local, middleware: {} });
  }
  const provider = globalThis.AI_SDK_DEFAULT_PROVIDER ?? gateway;
  return wrapLanguageModel({ model: provider.languageModel(id), middleware: {} });
}

function answers(part: Part) {
  switch (part.type) {
    case "text-delta":
    case "tool-input-delta":
      return part.delta.length > 0;
    case "tool-input-start":
    case "tool-call":
    case "tool-result":
    case "tool-approval-request":
    case "file":
    case "custom":
      return true;
    default:
      return false;
  }
}

// A reported zero is distinct from a cancelled call with no price.
function charge(part: Part) {
  if (!("providerMetadata" in part)) return;
  const price = part.providerMetadata?.gateway?.cost;
  if (price == null || price === "") return;
  const cost = Number(price);
  return Number.isFinite(cost) && cost >= 0 ? cost : undefined;
}

// Budget $1 per million input tokens for unpriced cancellations. Without
// Eve's estimate, approximate four characters per token including tool schemas.
function inputAllowance(options: Options, inputTokens?: number) {
  const tokens = inputTokens ?? Math.ceil(JSON.stringify([options.prompt, options.tools]).length / 4);
  return Math.max(1, tokens) / 1_000_000;
}

function race(first: Model, second: Model, options: Options, inputTokens?: number) {
  const answer = Promise.withResolvers<Response>();
  const calls = [first, second].map(model => ({ model, controller: new AbortController(), cost: undefined as number | undefined, pending: false }));
  const parent = options.abortSignal;
  let started = false;
  let settled = false;
  let failures = 0;
  const timer = setTimeout(startSecond, SLOW_MS);

  function startSecond() {
    if (started || settled) return;
    started = true;
    void attempt(1);
  }

  function finish() {
    settled = true;
    clearTimeout(timer);
    parent?.removeEventListener("abort", stop);
  }

  function stop() {
    finish();
    for (const call of calls) call.controller.abort(parent?.reason);
    answer.reject(parent?.reason);
  }

  async function attempt(index: number) {
    const call = calls[index];
    const other = calls[1 - index];
    const signal = parent ? AbortSignal.any([parent, call.controller.signal]) : call.controller.signal;
    try {
      call.pending = true;
      const response = await call.model.doStream({ ...options, abortSignal: signal });
      const reader = response.stream.getReader();
      const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
      if (signal.aborted) return cancel();
      signal.addEventListener("abort", cancel, { once: true });
      const prefix: Part[] = [];
      while (!settled) {
        const { value, done } = await reader.read();
        // A pending read can deliver its charge in the same turn as the winning read.
        if (!done) call.cost = charge(value) ?? call.cost;
        if (settled) return;
        if (done) throw new Error("Model ended without answering");
        if (value.type === "error") throw value.error;
        const stopped = value.type === "finish" && value.finishReason.unified === "stop";
        if (value.type === "finish" && !stopped) throw new Error("Model finished without answering");
        prefix.push(value);
        if (!stopped && !answers(value)) continue;

        // Claim the step before either stream can reach the SDK's tool executor.
        finish();
        other.controller.abort();
        if (index === 1) slowUntil = call.model.modelId === BACKUP ? Date.now() + SPELL_MS : 0;
        // Let already delivered reads account for their cost, without waiting for the loser.
        await Promise.resolve();
        const extra = other.cost ?? (other.pending ? inputAllowance(options, inputTokens) : 0);
        function includeCost(part: Part): Part {
          if (part.type !== "finish" || !extra) return part;
          const metadata = part.providerMetadata;
          return { ...part, providerMetadata: {
            ...metadata, gateway: { ...metadata?.gateway, cost: String((charge(part) ?? call.cost ?? 0) + extra) },
          } };
        }
        const stream = new ReadableStream<Part>({
          start(controller) {
            for (const part of prefix) controller.enqueue(includeCost(part));
          },
          async pull(controller) {
            const { done, value } = await reader.read();
            if (done) return controller.close();
            controller.enqueue(includeCost(value));
          },
          cancel(reason) { call.controller.abort(reason); },
        });
        answer.resolve({ ...response, stream });
        return;
      }
    } catch (error) {
      if (settled) return;
      call.pending = false;
      call.controller.abort();
      if (++failures === 2) {
        finish();
        answer.reject(error);
      } else startSecond();
    }
  }

  if (parent?.aborted) stop();
  else {
    parent?.addEventListener("abort", stop, { once: true });
    void attempt(0);
  }
  return answer.promise;
}

/** A tool that fails, such as a call with a missing word, tells the storyteller nothing. */
const failed = (output: unknown) => typeof output === "object" && output !== null && "type" in output && String(output.type).startsWith("error");

/** Whether a tool has answered since the player's last message. */
function toldSomething(messages: readonly { role: string; content: unknown }[]): boolean {
  const turn = messages.slice(messages.findLastIndex(({ role }) => role === "user") + 1);
  return turn.some(({ role, content }) => role === "tool" && Array.isArray(content) &&
    content.some((part) => part.type === "tool-result" && !failed(part.output)));
}

/** Two rules for every turn, kept by the loop and not by the storyteller's instructions. */
export const rulesFor = (configured?: string | EveLanguageModel) => defineHarness({
  // No reply until a tool has answered. A storyteller whose call failed otherwise makes up what it would have heard.
  async request(ctx, below) {
    const request = await below();
    if (ctx.purpose !== "turn" || toldSomething(request.messages)) return request;
    const quiet = Object.keys(request.tools).find((name) => name.endsWith("nothing_to_do"));
    // After three failed calls, all that is left to say is that nothing happened.
    return { ...request, toolChoice: ctx.step >= 3 && quiet ? { tool: quiet } : "required" };
  },
  // The gateway moves to another model when one fails, but not when it is slow, so that is done here.
  async call(ctx, below) {
    if (ctx.purpose !== "turn") return below();
    if (ctx.model?.promptCache?.gateway) {
      const reversed = Date.now() < slowUntil;
      const primary = model(ctx.model.id, configured);
      const backup = model(BACKUP);
      const [first, second] = reversed ? [backup, primary] : [primary, backup];
      return below({ model: wrapLanguageModel({
        model: first,
        middleware: { wrapStream: ({ params }) => race(first, second, params, ctx.estimatedInputTokens) },
      }) });
    }
    // Custom Eve models cannot be reconstructed from their IDs.
    if (Date.now() < slowUntil) return below({ model: BACKUP });
    try {
      return await below({ timeout: { firstChunkMs: SLOW_MS } });
    } catch (error) {
      if (ctx.hasEmittedOutput || ctx.abortSignal?.aborted) throw error;
      const answer = await below({ model: BACKUP });
      slowUntil = Date.now() + SPELL_MS;
      return answer;
    }
  },
});

export const rules = rulesFor();

/**
 * The rules go inside eve's own loop. Outside it, eve would try a slow model five times before the backup's turn.
 * The spending limits go outside it all, so a chat or person at a limit gets no model call.
 */
export const loopFor = (model?: string | EveLanguageModel) => ({
  replace: defineHarness({ use: [limits(), defaultCoreHarness, model ? rulesFor(model) : rules] }),
});
export const loop = loopFor();
