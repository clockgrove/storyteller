import { defaultCoreHarness, defineHarness } from "eve/experimental/harness";

import { limits } from "./spend.ts";

/** A reply takes two model calls or more. When one has not begun by now, another model takes over. */
const SLOW_MS = 4_000;
const BACKUP = "openai/gpt-6-luna";
/** Slow spells last, so after one the backup goes first for a while and the player waits only once. */
const SPELL_MS = 5 * 60_000;
let slowUntil = 0;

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
