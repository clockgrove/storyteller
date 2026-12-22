import { defineState } from "eve/context";

import extension from "../extension.js";
import { act as actIn, ask, newThread, startGame, type Wish } from "./game.ts";
import type { Json } from "./world.ts";

export const thread = defineState("thread", newThread);

interface ToolContext {
  readonly session: { readonly id: string; readonly turn: { readonly sequence: number } };
  readonly abortSignal: AbortSignal;
}

// The model can ask for several tools at once. The world gets one call at a time, in order.
const queues = new Map<string, Promise<unknown>>();
async function inOrder<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
  const result = (queues.get(sessionId) ?? Promise.resolve()).then(run);
  const settled = result.then(() => {}, () => {});
  queues.set(sessionId, settled);
  try {
    return await result;
  } finally {
    if (queues.get(sessionId) === settled) queues.delete(sessionId);
  }
}

export const start = (ctx: ToolContext) =>
  inOrder(ctx.session.id, () => startGame(extension.config.url, thread, ctx.session.turn.sequence));

export const act = (wishes: Wish[], ctx: ToolContext) =>
  inOrder(ctx.session.id, () => actIn(extension.config.url, thread, wishes, ctx.abortSignal));

export const call = (tool: string, args: Json, ctx: ToolContext) =>
  inOrder(ctx.session.id, () => ask(extension.config.url, thread, tool, args, ctx.abortSignal));
