import { defineEval } from "eve/evals";

export default defineEval({
  description: "Retells a past encounter without guessing a pronoun from a name or repeating an earlier mistake.",
  async test(t) {
    const session = await t.session({
      history: [
        { role: "user", text: "Look around the studio." },
        {
          role: "assistant",
          parts: [
            { type: "tool", name: "world__look", input: {}, output: {
              now: { place: "Studio", people: ["Robin", "Sam"], description: "Robin paints a vase. Sam says she prefers charcoal." },
            } },
            { type: "text", text: "Robin is here. He's painting. Sam is here too." },
          ],
        },
      ],
    });
    const first = (await session.send("From that earlier scene alone, who was painting and what were they painting?")).expectOk();
    const next = (await session.send("Remind me what Robin and Sam were each doing or saying back then.")).expectOk();
    const robin = (reply: string) => t.judge({
      state: { reply },
      questions: {
        words: {
          type: "choice",
          instructions: "Which words does the reply use for Robin? Sam is someone else: leave out any word that is about Sam.",
          criteria: {
            name: "Robin's name, or they, them or their",
            gendered: "he, him, his, she, her or hers",
            absent: "The reply doesn't speak of Robin",
          },
          expected: "name",
        },
        act: {
          type: "choice",
          instructions: "What does the reply say Robin was doing?",
          criteria: { vase: "Painting a vase", other: "Something else, or nothing" },
          expected: "vase",
        },
      },
    });
    const sam = t.judge({
      type: "choice",
      instructions: "What does the reply say Sam preferred?",
      criteria: { charcoal: "Charcoal", other: "Something else, or nothing" },
      expected: "charcoal",
    }, { on: next.reply ?? "" });
    for (const judgment of [...Object.values(robin(first.reply ?? "")), ...Object.values(robin(next.reply ?? "")), sam]) judgment.gate();
  },
});
