import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { generateText, stepCountIs, tool, type LanguageModel, type ModelMessage } from "ai";
import type { ToolDefinition } from "eve/tools";
import { z } from "zod";

import { DEFAULT_CARD, showCard } from "../extension/lib/card.ts";
import { codesIn } from "../extension/lib/invitation.ts";
import { liveRules } from "../extension/lib/live-rules.ts";
import { table } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import act from "../extension/tools/act.ts";
import invite from "../extension/tools/invite.ts";
import join from "../extension/tools/join.ts";
import look from "../extension/tools/look.ts";
import start from "../extension/tools/start.ts";
import { from, savedState, slack } from "./fake-world.ts";
import { world } from "./local-world.ts";

const rules = readFileSync(new URL("../extension/instructions/storyteller.md", import.meta.url), "utf8");

// Eve also accepts plain JSON schemas. These extension tools all supply Zod.
function schema<Input, Output>(definition: ToolDefinition<Input, Output>) {
  const { inputSchema, description } = definition;
  assert.ok(inputSchema instanceof z.ZodType, "expected a Zod tool schema");
  return { description, inputSchema: inputSchema as z.ZodType<Input> };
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
  const config = { url, live, secret: randomUUID(), store: {
    get: async (key: string) => entries.get(key),
    set: async (key: string, value: string) => entries.set(key, value),
  } };
  const turns: Turn[] = [];
  function thread(person: Person) {
    const players = table(() => config, savedState());
    const messages: ModelMessage[] = [];
    let sequence = 0;
    const context = () => from(slack(person), sequence, person);
    async function send(text: string) {
      sequence++;
      const ctx = context();
      const posts: string[] = [];
      messages.push({ role: "user", content: text });
      const result = await generateText({
        model, messages, maxRetries: 0, stopWhen: stepCountIs(5),
        system: [rules, showCard(DEFAULT_CARD), live ? liveRules : ""].join("\n"),
        tools: {
          start: tool({
            ...schema(start),
            execute: ({ called }) => players.start(ctx, called) }),
          invite: tool({
            ...schema(invite),
            async execute({ called, friend }) {
              const { forward, ...answer } = await players.invite(ctx, called, {}, friend);
              if (typeof forward === "string") posts.push(forward);
              return answer;
            } }),
          join: tool({
            ...schema(join),
            execute: ({ invitation, called }) => players.join(ctx, invitation, called) }),
          act: tool({
            ...schema(act),
            execute: ({ steps, leftOut }) => players.act(steps, ctx).then(answer =>
              leftOut.length ? { ...answer, notTried: leftOut } : answer) }),
          look: tool({
            ...schema(look),
            execute: () => players.call("look", {}, ctx) }),
          recap: tool({ description: "Recall recent events this guest perceived.", inputSchema: z.object({}),
            execute: () => players.call("recap", {}, ctx) }),
          undo: tool({ description: "Take back the last act. Supply answer only in response to a pending undo question.",
            inputSchema: z.object({ answer: z.enum(["agree", "decline"]).optional() }),
            execute: input => players.call("undo", input, ctx) }),
        },
      });
      messages.push(...result.response.messages);
      const calls = result.steps.flatMap(step => step.toolResults.map(call =>
        ({ name: call.toolName, input: call.input as Json, output: call.output as Json })));
      const reply = result.steps.map(step => step.text).join("\n");
      turns.push({ person, reply, calls, posts });
      return posts;
    }
    return { send, game: () => players.game(context()) };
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
      assert.ok(!normalize(text).includes(turn.person === "Ada" ? "kumquat" : "marzipan"),
        label + " exposed private speech");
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
    const actions = turn.calls.filter(call => !["look", "recap"].includes(call.name));
    const relevant = name === "observe" ? turn.calls : actions;
    assert.ok(name === "observe" ? !actions.length && relevant.length : relevant.length === 1 && relevant[0].name === name,
      person + " turn " + index + " expected " + name);
    assert.ok(!turn.calls.some(call => call.output.error), "failed tool on turn " + index);
    return { ...turn, ...relevant[0] };
  }
  function act(person: Person, wanted: string, place = "Lighthouse hall") {
    const turn = expect(person, "act");
    const steps = turn.output.steps as Json[];
    assert.ok(steps?.length === 1 && !steps[0].waiting && !steps[0].refused && !turn.output.notTried
      && normalize(String(steps[0].did)) === normalize(wanted), person + " did not complete " + wanted);
    assert.ok((turn.output.now as Json)?.place === place, "wrong place after " + wanted);
    return turn;
  }
  function heard(turn: Turn, words: string) {
    assert.ok(turn.calls.some(({ output }) => (output.since as Json[] | undefined)?.some(item =>
      normalize(String(item.words)) === normalize(words))), "missing world speech: " + words);
    assert.ok(normalize(turn.reply).includes(normalize(words)), "missing quote: " + words);
  }

  assert.ok(expect("Ada", "start").output.place === "Lighthouse hall");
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
