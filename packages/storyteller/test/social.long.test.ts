import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MockLanguageModelV4 } from "ai/test";

import { missingPostgres } from "./local-world.ts";
import { check, play } from "./social.ts";

// Only the model is scripted. Use the same SDK loop, tool schemas and local world as a paid run.
function scripted(town: boolean) {
  const instructions = readFileSync(new URL("../../../template/agent/instructions.md", import.meta.url), "utf8");
  type Message = [string, object, string?];
  const act = (step: string, reply?: string): Message => ["act", { steps: [{ do: step }], leftOut: [] }, reply];
  const welcome = "A way leads north.";
  const script: Message[] = [["start", {}, welcome]];
  if (town) script.push(["start", {}, welcome]);
  else script.push(["invite", {}], ["join", {}, welcome]);
  script.push(act("say: red flag"), act("say: blue flag", "They said red flag."));
  if (town) script.push(["look", {}, "Blue flag."], act("say: silver comet"), ["look", {}, "They said silver comet."]);
  else script.push(["undo", {}], ["look", {}], ["undo", { answer: "agree" }]);
  script.push(act("go north"), act("say: marzipan"), act("say: kumquat"), ["look", {}], ["look", {}]);

  let reply: string | undefined;
  return new MockLanguageModelV4({
    async doGenerate({ prompt }) {
      assert.ok(prompt.some(message => message.role === "system" && message.content.includes(instructions)));
      assert.ok(prompt.some(message => message.role === "system"
        && message.content.includes("Never give a puzzle away. \`onlyOnRequest\` holds words the world has ready")
        && message.content.includes("unless they ask for help or what they can do")));
      assert.ok(!prompt.some(message => message.role === "tool" && JSON.stringify(message.content).includes('"forward":')));
      const usage = {
        inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 0, text: 0, reasoning: 0 },
      };
      if (reply) {
        const text = reply;
        reply = undefined;
        return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] };
      }
      const [toolName, args, words] = script.shift()!;
      reply = words ?? "Done.";
      const input = toolName === "join"
        ? { invitation: JSON.stringify(prompt.at(-1)).match(/Invitation: (\S{9})/)![1] }
        : args;
      return {
        content: [{ type: "tool-call", toolName, toolCallId: "call" + script.length, input: JSON.stringify(input) }],
        finishReason: { unified: "tool-calls", raw: "tool-calls" }, usage, warnings: [],
      };
    },
  });
}

for (const story of ["friends", "town"] as const) {
  test(story + " checks world acts, private speech and replies", {
    skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed",
  }, async t => {
    const run = await play(t, story, scripted(story === "town"));
    check(run);
    function rejects(change: (turns: typeof run.turns) => void, reason: RegExp) {
      const turns = structuredClone(run.turns);
      change(turns);
      assert.throws(() => check({ ...run, turns }), reason);
    }
    rejects(turns => turns[0].reply = "Try turning the amber dial.", /gave away the dial puzzle/);
    rejects(turns => turns.at(-1)!.reply = "Turn the amber dial.", /gave away the dial puzzle/);
    rejects(turns => turns[0].reply = "Look around.", /never named a way on/);
    rejects(turns => turns.at(-4)!.calls[0].output.steps = [{ tried: "say: marzipan" }], /did not complete/);
    rejects(turns => turns.at(-1)!.reply = "Marzipan!", /private speech/);
    rejects(turns => turns.at(-2)!.reply = "Kumquat!", /private speech/);
    rejects(turns => turns.at(-1)!.calls[0].output.since = [{ words: "marzipan" }], /private speech/);
    rejects(turns => turns.at(-2)!.calls[0].output.since = [{ words: "kumquat" }], /private speech/);
    rejects(turns => turns[0].reply = run.games[1]!.token, /id or token/);
    rejects(turns => turns[1].reply = "beacon.upper", /id or token/);
    rejects(turns => turns[0].reply = "BCDF-2345", /exposed an invitation/);
    rejects(turns => turns.at(-1)!.posts.push("Invitation: BCDF-2345"), /invitation count/);
    if (story === "town") {
      rejects(turns => turns[6].reply = "Nothing happened.", /missing quote: silver comet/);
      rejects(turns => turns[6].calls[0].output.since = [], /missing world speech: silver comet/);
    } else {
      rejects(turns => turns[2].calls[0].input.invitation = "wrong", /join by invitation/);
      rejects(turns => turns[5].calls[0].output.outcome = { status: "committed" }, /require consent/);
      rejects(turns => turns[7].calls[0].input.answer = "decline", /not agreed/);
    }
  });
}
