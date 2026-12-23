import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

// The whole cave, in the words a person would text. This calls a real model and costs a few cents.
const texts = [
  "hey can i play the cave game",
  "grab the lantern and go outside",
  "climb down into the crack",
  "its dark, light the lantern",
  "keep going down",
  "ok blow the lantern out and have a listen",
  "ooh grab that stone",
  "light the lantern again and head all the way back to the hut",
  "pop the stone on the sill",
];

export default defineEval({
  description: "Wins the cave by casual text, and shows no id on the way.",
  async test(t) {
    const session = await t.session();
    let reply = "";
    for (const text of texts) {
      reply = (await session.send(text)).expectOk().reply ?? "";
      t.check(reply, satisfies((said) => !/cave\.|visitor-|guest|[0-9a-f]{16}/i.test(String(said)), "shows no id"));
    }
    t.succeeded();
    t.calledTool("world__act", { output: (output: unknown) => ((output as { steps?: { gameOver?: string }[] }).steps ?? []).some((step) => step.gameOver === "won") });
    t.check(reply, satisfies((said) => /\bw[oi]n/i.test(String(said)), "says they won"));
  },
});
