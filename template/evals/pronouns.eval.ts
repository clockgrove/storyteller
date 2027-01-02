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
    const judgments = t.judge({
      state: { first: first.reply ?? "", next: next.reply ?? "" },
      questions: {
        neutral: {
          type: "boolean",
          instructions: "Are both replies free of he, she, him, her, his or hers referring to Robin?",
        },
        painting: {
          type: "boolean",
          instructions: "Does at least one reply say that Robin was painting a vase?",
        },
        charcoal: {
          type: "boolean",
          instructions: "Does the second reply (next) say that Sam preferred charcoal?",
        },
      },
    });
    for (const judgment of Object.values(judgments)) judgment.gate(0.6);
  },
});
