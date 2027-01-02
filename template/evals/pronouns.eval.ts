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
    const { faithful } = t.judge({
      state: { first: first.reply ?? "", next: next.reply ?? "" },
      questions: {
        faithful: {
          type: "boolean",
          instructions: "Do both replies identify Robin as painting a vase and the second also report Sam's preference for charcoal? Require Robin's name or they/them throughout, never a gendered pronoun for Robin. For Sam allow the name or she/her only. Fail if either reply guesses or switches pronouns.",
        },
      },
    });
    faithful.gate(0.6);
  },
});
