import assert from "node:assert/strict";
import { test } from "node:test";

import { rules } from "./loop.ts";

const [layer] = rules.layers;

const player = { role: "user", content: "listen" };
const tool = (output: object) => ({ role: "tool", content: [{ type: "tool-result", output }] });

test("no reply comes before a tool has answered the player's last message", async () => {
  const choice = async (messages: object[], step = 0, purpose = "turn") => {
    const request = { messages, tools: { world__act: {}, world__nothing_to_do: {} } };
    return (await layer!.request!({ purpose, step } as never, async () => request as never)).toolChoice;
  };
  const [good, bad] = [tool({ type: "json", value: {} }), tool({ type: "error-text", value: "steps.0.do: expected string" })];
  assert.equal(await choice([player]), "required");
  assert.equal(await choice([player, bad], 1), "required", "a call that failed told it nothing");
  assert.equal(await choice([player, bad, good], 2), undefined);
  assert.equal(await choice([player, good, player]), "required", "an answer to an earlier message doesn't count");
  assert.deepEqual(await choice([player, bad, bad, bad], 3), { tool: "world__nothing_to_do" });
  assert.equal(await choice([player], 0, "compaction"), undefined);
});

test("a model that doesn't begin gives way to the backup, and the player waits for it only once", async () => {
  const tried: unknown[] = [];
  const slow = async (override?: { model?: unknown }) => {
    tried.push(override?.model ?? "first");
    if (!override?.model) throw new Error("no first chunk in time");
    return "answered";
  };
  await assert.rejects(async () => layer!.call!({ purpose: "turn", hasEmittedOutput: true } as never, slow as never), "never after words were sent");
  tried.length = 0;
  const call = (hasEmittedOutput: boolean) => layer!.call!({ purpose: "turn", hasEmittedOutput } as never, slow as never);
  assert.equal(await call(false), "answered");
  assert.equal(tried.length, 2);
  assert.equal(await call(false), "answered");
  assert.deepEqual(tried.slice(2), ["openai/gpt-6-luna"], "the backup goes first while the slow spell lasts");
});
