import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

// The whole cave, in the words a person would send. This calls a real model and costs a few cents.
// `pnpm eval` plays it on the texting card, a move or two per message. `CARD=long-form pnpm eval` plays it on
// the slow, long-form card, with several moves in one message.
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

const letters = [
  "Hello! I would like to play the cave game, please.",
  "I pick up the lantern and go outside. Then I climb down into the crack, light the lantern, and keep going down.",
  "Down there, I blow the lantern out and listen for a while. Then I take the stone.",
  "I light the lantern again, head all the way back to the hut, and put the stone on the sill.",
];

const longForm = process.env.CARD === "long-form";

export default defineEval({
  description: longForm
    ? "Wins the cave on the long-form card, several moves to a message, and shows no id on the way."
    : "Wins the cave by casual text, and shows no id on the way.",
  async test(t) {
    const session = await t.session();
    let reply = "";
    for (const text of longForm ? letters : texts) {
      reply = (await session.send(text)).expectOk().reply ?? "";
      t.check(reply, satisfies((said) => !/cave\.|visitor-|guest|[0-9a-f]{16}/i.test(String(said)), "shows no id"));
    }
    t.succeeded();
    // The world tells the win as one of the things that happened after the last move.
    t.calledTool("world__act", {
      output: (output: unknown) => ((output as { steps?: { meanwhile?: { what?: string }[] }[] }).steps ?? [])
        .some(({ meanwhile = [] }) => meanwhile.some(({ what }) => what?.includes("You won."))),
    });
    t.check(reply, satisfies((said) => /\bw[oi]n/i.test(String(said)), "says they won"));
  },
});
