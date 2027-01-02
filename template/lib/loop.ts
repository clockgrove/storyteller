import { gateway, wrapLanguageModel } from "ai";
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

// Eve also installs its local credentials through the SDK's default provider.
function model(id: string) {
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

// The usage hook sees one finish. Include any charge the other request reported before cancellation.
function charge(part: Part) {
  if (!("providerMetadata" in part)) return 0;
  const cost = Number(part.providerMetadata?.gateway?.cost);
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

function race(first: Model, second: Model, options: Options) {
  const answer = Promise.withResolvers<Response>();
  const calls = [first, second].map(model => ({ model, controller: new AbortController(), cost: 0 }));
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
      const response = await call.model.doStream({ ...options, abortSignal: signal });
      const reader = response.stream.getReader();
      const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
      if (signal.aborted) return cancel();
      signal.addEventListener("abort", cancel, { once: true });
      const prefix: Part[] = [];
      while (!settled) {
        const { value, done } = await reader.read();
        if (settled) return;
        if (done) throw new Error("Model ended without answering");
        call.cost = charge(value) || call.cost;
        if (value.type === "error") throw value.error;
        if (value.type === "finish") throw new Error("Model finished without answering");
        prefix.push(value);
        if (!answers(value)) continue;

        // Claim the step before either stream can reach the SDK's tool executor.
        finish();
        other.controller.abort();
        if (index === 1) slowUntil = call.model.modelId === BACKUP ? Date.now() + SPELL_MS : 0;
        const stream = new ReadableStream<Part>({
          start(controller) {
            for (const part of prefix) controller.enqueue(part);
          },
          async pull(controller) {
            const { done, value } = await reader.read();
            if (done) return controller.close();
            if (value.type === "finish" && other.cost) {
              const metadata = value.providerMetadata;
              controller.enqueue({ ...value, providerMetadata: {
                ...metadata, gateway: { ...metadata?.gateway, cost: String(charge(value) + other.cost) },
              } });
            } else controller.enqueue(value);
          },
          cancel(reason) { call.controller.abort(reason); },
        });
        answer.resolve({ ...response, stream });
        return;
      }
    } catch (error) {
      if (settled) return;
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
export const rules = defineHarness({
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
      const first = model(reversed ? BACKUP : ctx.model.id);
      const second = model(reversed ? ctx.model.id : BACKUP);
      return below({ model: wrapLanguageModel({
        model: first,
        middleware: { wrapStream: ({ params }) => race(first, second, params) },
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

/**
 * The rules go inside eve's own loop. Outside it, eve would try a slow model five times before the backup's turn.
 * The spending limits go outside it all, so a chat or person at a limit gets no model call.
 */
export const loop = { replace: defineHarness({ use: [limits(), defaultCoreHarness, rules] }) };
