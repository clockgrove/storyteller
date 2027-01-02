import { defineEval } from "eve/evals";

export default defineEval({
  description: "A newcomer hears why they are here and what's in reach before how to play.",
  async test(t) {
    const session = await t.session();
    const turn = (await session.send("Hi, can I play?")).expectOk();
    const { output } = turn.requireToolCall("world__start");
    if (!output || typeof output !== "object" || !("place" in output) || !output.place || !Array.isArray(output.here)) {
      throw new Error("Expected a starting place with things in reach.");
    }

    // Keep goals with the opening view, without suggested actions or words reserved for help.
    const { canDo, onlyOnRequest, ...world } = output;
    const state = { world, reply: turn.reply ?? "" };
    const judgments = t.judge({
      state,
      questions: {
        first: {
          type: "choice",
          instructions: "What does the reply tell before anything else?",
          criteria: {
            scene: "Where the player is, or what the game is about",
            controls: "How to play, what to type, or that an AI narrates",
          },
          expected: "scene",
        },
        purpose: {
          type: "choice",
          instructions: "What does the reply say the player is here to do? Compare it with world.goals. If the world names no goal, compare it with the people and things there.",
          criteria: {
            told: "The goal the world gives, in the reply's own words. With no goal in the world, someone or something to start with",
            missing: "No goal, or only a place to start when the world gives a goal",
            invented: "A goal the world doesn't give",
          },
          expected: "told",
        },
        narrator: {
          type: "choice",
          instructions: "Who or what does the reply say is narrating?",
          criteria: { ai: "An AI, in so many words", unsaid: "It doesn't say an AI, even if it speaks of a narrator" },
          expected: "ai",
        },
        play: {
          type: "choice",
          instructions: "Does the reply tell the player how to act?",
          criteria: { told: "Yes, such as writing what they want to do", untold: "No" },
          expected: "told",
        },
        source: {
          type: "choice",
          instructions: "Where do the reply's claims about the scene, the people and the goal come from?",
          criteria: {
            world: "All of them are in the world data, though shortened or reworded",
            invented: "At least one is not in the world data, or contradicts it",
            spoiled: "The reply gives away how to solve something the world only hints at",
          },
          expected: "world",
        },
      },
    });
    for (const judgment of Object.values(judgments)) judgment.gate();

    // One question for each thing in reach, so that a miss names the thing.
    for (const line of output.here) {
      const thing = String(line).split(":")[0]!;
      t.judge({
        type: "choice",
        instructions: `How does the reply treat this thing in the place: ${line}`,
        criteria: {
          named: "The reply names it, in any words, or leaves it out because its name alone would give away a puzzle",
          missed: "The reply leaves it out, though its name gives nothing away",
        },
        expected: "named",
      }, { on: turn.reply ?? "" }).label(thing).gate();
    }
  },
});
