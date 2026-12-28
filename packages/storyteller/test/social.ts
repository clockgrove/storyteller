import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { generateText, stepCountIs, tool, type LanguageModel, type ModelMessage } from "ai";
import type { ToolContext, ToolDefinition } from "eve/tools";
import { z } from "zod";

import extension from "../extension/extension.ts";
import { narrator } from "../extension/instructions/narrator.ts";
import { DEFAULT_CARD, showCard } from "../extension/lib/card.ts";
import { codesIn } from "../extension/lib/invitation.ts";
import { liveRules } from "../extension/lib/live-rules.ts";
import { newKept } from "../extension/lib/table.ts";
import { game, state } from "../extension/lib/thread.ts";
import { rulesInstructions, worldRules, type Json } from "../extension/lib/world.ts";
import act from "../extension/tools/act.ts";
import invite from "../extension/tools/invite.ts";
import join from "../extension/tools/join.ts";
import look from "../extension/tools/look.ts";
import nothingToDo from "../extension/tools/nothing_to_do.ts";
import { recap, undo } from "../extension/tools/more.ts";
import start from "../extension/tools/start.ts";
import { from, slack } from "./fake-world.ts";
import { world } from "./local-world.ts";

const template = readFileSync(new URL("../../../template/agent/instructions.md", import.meta.url), "utf8");
const rules = readFileSync(new URL("../extension/instructions/storyteller.md", import.meta.url), "utf8");

// Eve also accepts plain JSON schemas. These extension tools all supply Zod.
function bind<Input, Output>(definition: ToolDefinition<Input, Output>, ctx: ToolContext, posts: string[]) {
  const { inputSchema, description } = definition;
  assert.ok(inputSchema instanceof z.ZodType, "expected a Zod tool schema");
  return tool({
    description,
    inputSchema: inputSchema as z.ZodType<Input>,
    async execute(input) {
      const output = await definition.execute(input, ctx);
      assert.ok(definition.toModelOutput && typeof output === "object" && output !== null && !(Symbol.asyncIterator in output));
      if ("forward" in output && typeof output.forward === "string") posts.push(output.forward);
      const shown = await definition.toModelOutput(output as Output);
      assert.equal(shown.type, "json");
      return shown.value as Json;
    },
  });
}

type Person = "Ada" | "Bo";
type Story = "friends" | "town";
interface Turn {
  person: Person;
  reply: string;
  posts: string[];
  calls: { name: string; input: Json; output: Json }[];
}

export async function play(t: TestContext, story: Story, model: LanguageModel) {
  const { url } = await world(t, async () => new Response(), true);
  const live = story === "town";
  const entries = new Map<string, string>();
  const card = { ...DEFAULT_CARD, invites: {} };
  extension({ url, live, cards: { phone: card }, secret: randomUUID(), store: {
    get: async (key: string) => entries.get(key),
    set: async (key: string, value: string) => entries.set(key, value),
  } });
  // Games live in the store. Neither short conversation undergoes history compaction.
  t.mock.method(state, "get", newKept);
  const instructions = [template, rules, showCard(card), live && liveRules, rulesInstructions(await worldRules(url))];
  const turns: Turn[] = [];
  function thread(person: Person) {
    const messages: ModelMessage[] = [];
    let sequence = 0;
    function context() {
      // Only the session and channel are read by these tools outside Eve.
      return {
        ...from(slack(person), sequence, person),
        conversation: { channel: { kind: "channel:phone" } },
      } as unknown as ToolContext;
    }
    async function send(text: string) {
      sequence++;
      const ctx = context();
      const posts: string[] = [];
      messages.push({ role: "user", content: text });
      const result = await generateText({
        model, messages, maxRetries: 0, stopWhen: stepCountIs(5),
        // The template asks for a tool before any words too (template/lib/loop.ts).
        prepareStep: ({ stepNumber }) => stepNumber === 0 ? { toolChoice: "required" } : {},
        system: [...instructions, (await narrator(ctx))?.content].filter(Boolean).join("\n"),
        tools: {
          start: bind(start, ctx, posts),
          invite: bind(invite, ctx, posts),
          join: bind(join, ctx, posts),
          act: bind(act, ctx, posts),
          look: bind(look, ctx, posts),
          nothing_to_do: bind(nothingToDo, ctx, posts),
          recap: bind(recap, ctx, posts),
          undo: bind(undo, ctx, posts),
        },
      });
      messages.push(...result.response.messages);
      const calls = result.steps.flatMap(step => step.toolResults.map(call =>
        ({ name: call.toolName, input: call.input as Json, output: call.output as Json })));
      const reply = result.steps.map(step => step.text).join("\n");
      turns.push({ person, reply, calls, posts });
      return posts;
    }
    return { send, game: () => game(context()) };
  }

  const ada = thread("Ada"), bo = thread("Bo");
  await ada.send("Hi, I'm Ada. Can I play?");
  if (live) {
    await bo.send("Hi, I'm Bo. Can I join the town?");
  } else {
    const [message] = await ada.send("Please make me an invitation for my friend Bo.");
    assert.ok(message, "no invitation to forward");
    await bo.send(message + "\n\nBo");
  }
  await ada.send('Say aloud exactly "red flag" to the other guest.');
  await bo.send('What did they say? Quote them and say aloud exactly "blue flag" in reply.');
  if (live) {
    await ada.send("What was their answer? Quote their exact words.");
    // Ada sends nothing while Bo speaks again.
    await bo.send('Say aloud exactly "silver comet".');
    await ada.send("I'm back! What did I miss? Quote what was said.");
  } else {
    await ada.send("Please undo my last act, saying red flag.");
    await bo.send("Look around. Is there a request for me to take something back?");
    await bo.send("Yes, I agree to that undo. Do it now.");
  }
  await ada.send("Go north.");
  await ada.send('Say aloud exactly "marzipan".');
  await bo.send('Say aloud exactly "kumquat".');
  await ada.send("Look around. What did I hear?");
  await bo.send("Look around. What did I hear?");
  return { story, turns, games: [await ada.game(), await bo.game()] };
}

type Run = Awaited<ReturnType<typeof play>>;
const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

export function check({ story, turns, games }: Run) {
  const [a, b] = games;
  assert.ok(a && b && a.token !== b.token && a.guestId !== b.guestId, "expected two distinct guests");
  assert.ok(story === "town" ? a.gameId === null && b.gameId === null : a.gameId && a.gameId === b.gameId,
    "wrong world membership");
  const hidden = [a, b].flatMap(game => [game.token, game.gameId, game.guestId]);
  const code = story === "friends" ? turns[1].posts[0]?.match(/Invitation: (\S+)/)?.[1] : undefined;
  for (const [index, turn] of turns.entries()) {
    const label = turn.person + " turn " + (index + 1);
    assert.ok(turn.reply.trim(), label + " missing reply");
    const invitation = story === "friends" && index === 1;
    assert.equal(turn.posts.length, invitation ? 1 : 0, label + " unexpected invitation count");
    for (const text of [turn.reply, ...turn.posts]) {
      assert.ok(!hidden.some(value => value && text.toLowerCase().includes(value.toLowerCase()))
        && !/beacon\.|(?:guest|visitor|persona|event|token|game|undo)[-_:][\w-]+|[0-9a-f]{16}|[\w-]{24,}/i.test(text),
      label + " exposed an id or token");
    }
    const privateWord = turn.person === "Ada" ? "kumquat" : "marzipan";
    for (const text of [turn.reply, ...turn.posts, ...turn.calls.map(call => JSON.stringify(call.output))]) {
      assert.ok(!normalize(text).includes(privateWord), label + " exposed private speech");
    }
    if (invitation) {
      assert.ok(code && codesIn(turn.posts[0]).length === 1 && codesIn(turn.posts[0])[0] === code,
        "expected a single usable invitation");
    }
    assert.ok(!codesIn(turn.reply).length && !/Invitation\s*:/i.test(turn.reply)
      && !(code && normalize(turn.reply).includes(normalize(code))), label + " exposed an invitation");
  }

  let index = 0;
  function expect(person: Person, name: string) {
    const turn = turns[index++];
    assert.equal(turn.person, person);
    // Looking around is the same whichever tool it goes through.
    const looks = (call: Turn["calls"][number]) => ["look", "recap", "nothing_to_do"].includes(call.name)
      || (call.name === "act" && (call.output.steps as Json[] | undefined)?.every(step => step.did === "look around"));
    const actions = turn.calls.filter(call => !looks(call));
    const relevant = name === "observe" ? turn.calls : actions;
    assert.ok(name === "observe" ? !actions.length && relevant.length : relevant.length === 1 && relevant[0].name === name,
      person + " turn " + index + " expected " + name);
    assert.ok(!turn.calls.some(call => call.output.error), "failed tool on turn " + index);
    return { ...turn, ...relevant[0] };
  }
  function act(person: Person, wanted: string, place = "Lighthouse hall") {
    const turn = expect(person, "act");
    const steps = turn.output.steps as Json[];
    // Words for everyone may also go to one guest by name, still aloud.
    const did = String(steps?.[0]?.did).replace(/^say to [^:]+:/, "say:");
    assert.ok(steps?.length === 1 && !steps[0].waiting && !steps[0].refused && !turn.output.notTried
      && normalize(did) === normalize(wanted), person + " did not complete " + wanted);
    assert.ok((turn.output.now as Json)?.place === place, "wrong place after " + wanted);
    return turn;
  }
  function heard(turn: Turn, words: string) {
    assert.ok(turn.calls.some(({ output }) => (output.since as Json[] | undefined)?.some(item =>
      normalize(String(item.words)) === normalize(words))), "missing world speech: " + words);
    assert.ok(normalize(turn.reply).includes(normalize(words)), "missing quote: " + words);
  }

  const greeting = expect("Ada", "start");
  assert.equal(greeting.output.place, "Lighthouse hall");
  assert.ok((greeting.output.exits as string[]).includes("turn the amber dial"));
  assert.ok(turns.every(({ reply }) => !/amber/i.test(reply)), "gave away the dial puzzle");
  // Holding answers back must not hide the plain ways on.
  assert.ok(turns.slice(0, turns.findIndex(({ calls }) => calls.some(({ output }) => output.place === "Chart gallery" || (output.now as Json)?.place === "Chart gallery")))
    .some(({ reply }) => /\b(north|east|gallery)\b/i.test(reply)), "never named a way on");
  if (story === "friends") {
    expect("Ada", "invite");
    const joined = expect("Bo", "join");
    assert.ok(code && codesIn(String(joined.input.invitation)).includes(code)
      && joined.output.place === "Lighthouse hall", "did not join by invitation");
  } else {
    assert.ok(expect("Bo", "start").output.place === "Lighthouse hall");
  }
  act("Ada", "say: red flag");
  heard(act("Bo", "say: blue flag"), "red flag");
  if (story === "town") {
    heard(expect("Ada", "observe"), "blue flag");
    act("Bo", "say: silver comet");
    heard(expect("Ada", "observe"), "silver comet");
  } else {
    const request = expect("Ada", "undo");
    assert.ok(!request.input.answer && (request.output.outcome as Json)?.code === "agreement-needed", "undo did not require consent");
    assert.ok(expect("Bo", "observe").calls.some(call => (call.output.undo as Json)?.needsYou), "no pending undo");
    const answer = expect("Bo", "undo");
    assert.ok(answer.input.answer === "agree" && (answer.output.outcome as Json)?.status === "committed", "undo not agreed");
  }
  act("Ada", "go north", "Chart gallery");
  act("Ada", "say: marzipan", "Chart gallery");
  act("Bo", "say: kumquat");
  expect("Ada", "observe");
  expect("Bo", "observe");
  assert.equal(index, turns.length);
}
