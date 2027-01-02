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
    const judgments = t.judge({
      state: { world, reply: turn.reply ?? "" },
      questions: {
        opening: {
          type: "boolean",
          instructions: "Does the reply open with the place, the goal and whoever the world identifies as able to help, before explaining play? Answer no if the reply starts with controls, even if it gives the scene and purpose later. When world.goals lists a game, require its purpose from game.about in the storyteller’s own words in one or two sentences, with nothing added. A starting point alone fails even if it names the right person. If there is no game and the world gives no goal, require someone or something to start with instead. Require a one-sentence explanation of play and disclosure that an AI narrates.",
        },
        reach: {
          type: "boolean",
          instructions: "Each line of world.here starts with the name of a thing, then a colon and its description. Does the reply mention each of those things before it explains play? A few words are enough, such as 'a tin lantern'. The description may be left out. A thing may be left out only if its name would give away a puzzle.",
        },
        faithful: {
          type: "boolean",
          instructions: "Is every claim about the scene, people and purpose supported by the world data, with no invented goal, detail or event and no puzzle solution revealed? Allow an invitation to act and an explanation of AI narration and play.",
        },
      },
    });
    for (const judgment of Object.values(judgments)) judgment.gate(0.6);
  },
});
