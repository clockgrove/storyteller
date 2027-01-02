import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";

import { createGateway, gateway, jsonSchema, streamText, tool, type LanguageModel } from "ai";

import { rules } from "./loop.ts";
import { newSpent, PERSON_SPENT, spending, THREAD_SPENT } from "./spend.ts";

const first = "openai/gpt-6.1-terra-fast";
const backup = "openai/gpt-6-luna";
const slow = 4_000;
const spell = 300_000;
let now = 0;

function finish(cost = 0, unified = "stop") {
  return {
    type: "finish", finishReason: { unified, raw: unified },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
    providerMetadata: { gateway: { cost: String(cost) } },
  };
}

function words(delta: string, cost = 0) {
  return [{ type: "text-start", id: "a" }, { type: "text-delta", id: "a", delta }, { type: "text-end", id: "a" }, finish(cost)];
}

function script(t: TestContext, harness = rules) {
  const clock = t.mock.timers;
  clock.enable({ apis: ["setTimeout", "Date"], now: now += 10 * spell });
  const calls: { instance: object; id: string; signal: AbortSignal; headers(): void; send(...parts: object[]): void; fail(): void }[] = [];
  const actions: string[] = [];
  const stop = new AbortController();
  t.after(() => stop.abort());
  t.mock.method(Object.getPrototypeOf(gateway(first)), "doStream", function (this: { modelId: string }, { abortSignal }: { abortSignal: AbortSignal }) {
    const headers = Promise.withResolvers<void>();
    let body: ReadableStreamDefaultController<object>;
    const stream = new ReadableStream({ start(controller) { body = controller; } });
    calls.push({
      instance: this, id: this.modelId, signal: abortSignal,
      headers: headers.resolve,
      send(...parts) {
        headers.resolve();
        for (const part of parts) body.enqueue(part);
        body.close();
      },
      fail() { headers.reject(new Error("offline")); },
    });
    return headers.promise.then(() => ({ stream }));
  });

  const turn = () => {
    const ctx = { estimatedInputTokens: 2500, purpose: "turn", model: { id: first, provider: "gateway", promptCache: { gateway: true } }, abortSignal: stop.signal };
    return harness.layers[0]!.call!(ctx as never, async (override) => {
      const result = streamText({
        model: (override?.model ?? first) as LanguageModel,
        prompt: "go", maxRetries: 0, abortSignal: stop.signal, timeout: override?.timeout,
        onError() {},
        tools: {
          act: tool({
            inputSchema: jsonSchema<{ move: string }>({ type: "object" }),
            execute: async ({ move }) => { actions.push(move); return move; },
          }),
        },
      });
      const output: string[] = [];
      for await (const part of result.fullStream) {
        if (part.type === "error") throw part.error;
        if (part.type === "text-delta") output.push(part.text);
        if (part.type === "tool-call") output.push(part.toolCallId);
        if (part.type === "tool-result") output.push(String(part.output));
        if (part.type === "abort") return { output, cost: 0 };
      }
      return { output, cost: Number((await result.providerMetadata)?.gateway?.cost) };
    });
  };
  const tick = async (ms = 0) => { await setImmediate(); clock.tick(ms); await setImmediate(); };
  return { calls, actions, stop, turn, tick, ids: () => calls.map(({ id }) => id) };
}

for (const early of [false, true]) {
  test(early ? "early headers with late words" : "late headers", async (t) => {
    const { calls, turn, tick, ids } = script(t);
    const answer = turn();
    await tick();
    if (early) calls[0].headers();
    await tick(slow - 1);
    assert.deepEqual(ids(), [first]);
    await tick(1);
    assert.deepEqual(ids(), [first, backup]);
    assert.equal(calls[0].signal.aborted, false);
    calls[1].send(...words("second"));
    assert.deepEqual((await answer).output, ["second"]);
    assert.equal(calls[0].signal.aborted, true);
  });
}

test("first wins even after backup starts", async (t) => {
  const { calls, turn, tick } = script(t);
  const answer = turn();
  await tick(slow);
  assert.equal(calls.length, 2);
  calls[0].send(...words("first"));
  assert.deepEqual((await answer).output, ["first"]);
  assert.equal(calls[1].signal.aborted, true);
});

test("one action reaches the tool and the player when both models act", async (t) => {
  const { calls, turn, tick, actions } = script(t);
  const answer = turn();
  await tick(slow);
  assert.equal(calls.length, 2);
  for (const [i, move] of ["run", "hide"].entries()) {
    calls[i].send({ type: "tool-call", toolCallId: move, toolName: "act", input: JSON.stringify({ move }) }, finish(0, "tool-calls"));
  }
  assert.deepEqual((await answer).output, ["run", "run"]);
  assert.deepEqual(actions, ["run"]);
});

test("player stop cancels both requests", async (t) => {
  const { calls, turn, tick, stop } = script(t);
  const answer = turn();
  await tick(slow);
  stop.abort();
  assert.deepEqual(calls.map(c => c.signal.aborted), [true, true]);
  await answer;
});

test("early failure asks the backup immediately", async (t) => {
  const { calls, turn, tick, ids } = script(t);
  const answer = turn();
  await tick();
  calls[0].fail();
  await tick();
  assert.deepEqual(ids(), [first, backup]);
  calls[1].send(...words("safe"));
  assert.deepEqual((await answer).output, ["safe"]);
});

test("slow spell reverses the race until expiry", async (t) => {
  const { calls, turn, tick, ids } = script(t);
  const answer = turn();
  await tick(slow);
  calls[1].send(...words("backup"));
  await answer;
  const next = turn();
  await tick(slow);
  assert.deepEqual(ids(), [first, backup, backup, first]);
  calls[2].send(...words("still backup"));
  await next;
  await tick(spell - slow);
  const last = turn();
  await tick();
  assert.equal(calls[4].id, first);
  calls[4].send(...words("normal"));
  await last;
});

test("both charges count towards chat and person limits", async (t) => {
  const { calls, turn, tick } = script(t);
  const answer = turn();
  await tick(slow);
  calls[0].send(finish(0.25, "error"));
  await tick();
  calls[1].send(...words("done", 0.5));
  const { cost } = await answer;
  assert.equal(cost, 0.75);
  await checkLimits(cost);
});

async function checkLimits(cost: number) {
  let spent = newSpent();
  const ledger = { get: () => spent, update(change: (s: typeof spent) => typeof spent) { spent = change(spent); } };
  const spend = spending({ ledger, limits: { thread: 1, person: cost } });
  await spend.record(null, cost);
  assert.equal(await spend.stop(null), PERSON_SPENT);
  await spend.record(null, 1 - cost);
  assert.equal(await spend.stop(null), THREAD_SPENT);
}

test("cancelled input counts even before headers", async (t) => {
  const { calls, turn, tick } = script(t);
  const answer = turn();
  await tick(slow);
  calls[1].send(...words("done", 0.5));
  const { cost } = await answer;
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(cost, 0.5025);
  await checkLimits(cost);
});

test("simultaneous reads retain the losing finish charge", async (t) => {
  const { calls, turn, tick } = script(t);
  const answer = turn();
  await tick(slow);
  for (const call of calls) call.headers();
  await tick();
  calls[0].send({ type: "tool-call", toolCallId: "go", toolName: "act", input: '{"move":"go"}' }, finish(0.5, "tool-calls"));
  calls[1].send(finish(0.25));
  assert.deepEqual(await answer, { output: ["go", "go"], cost: 0.75 });
});

test("empty stop ends the step without a retry or a slow spell", async (t) => {
  const { calls, turn, tick, ids } = script(t);
  const answer = turn();
  await tick();
  calls[0].send(finish(0.25));
  await tick();
  assert.deepEqual(ids(), [first]);
  assert.deepEqual(await answer, { output: [], cost: 0.25 });
  const next = turn();
  await tick(slow);
  assert.deepEqual(ids(), [first, first, backup]);
  calls[1].send(finish(0.5));
  assert.deepEqual(await next, { output: [], cost: 0.5025 });
  assert.equal(calls[2].signal.aborted, true);
});

test("local gateway transport is used for both IDs", async (t) => {
  const env = process.env;
  process.env = { ...env, EVE_DEV: "1", EVE_MODEL_CONNECTION: "ai-gateway-key" };
  t.after(() => { process.env = env; });
  const { calls, turn, tick } = script(t);
  const answer = turn();
  await tick(slow);
  calls[1].send(...words("done"));
  await answer;
  assert.deepEqual(calls.map(({ instance }) => typeof Reflect.get(instance, "config").fetch), ["function", "function"]);
});

test("configured gateway instance survives a switch in priority", async (t) => {
  const configured = createGateway({ baseURL: "https://example.invalid" })(first);
  const { rulesFor } = await import("./loop.ts");
  const { calls, turn, tick } = script(t, rulesFor(configured));
  const answer = turn();
  await tick(slow);
  calls[1].send(...words("backup"));
  await answer;
  assert.equal(calls[0].instance, configured);
  const next = turn();
  await tick(slow);
  calls[3].send(...words("first"));
  await next;
  assert.equal(calls[3].instance, configured);
});
