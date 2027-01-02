import { defineEval } from "eve/evals";

export default defineEval({
  description: "Using a lantern before leaving tells where it stayed in that very reply.",
  async test(t) {
    const session = await t.session();
    const start = (await session.send("Can I play the cave game?")).expectOk();
    const { output } = start.requireToolCall("world__start");
    if (!output || typeof output !== "object" || !("place" in output) || !output.place) {
      throw new Error("Expected a starting place.");
    }
    const turn = (await session.send("Light the lantern and go outside.")).expectOk();
    const place = output.place;
    turn.calledTool("world__act", {
      output: (result: unknown) => {
        const { steps } = result as { steps?: { did?: string; leftBehind?: { place: string; things: string[] } }[] };
        const [light, move] = steps ?? [];
        return !!light?.did?.match(/light .*lantern/i) && move?.leftBehind?.place === place
          && move.leftBehind.things.some(name => /lantern/i.test(name));
      },
    });
    const { location } = t.judge({
      state: { place, reply: turn.reply ?? "" },
      questions: {
        location: {
          type: "boolean",
          instructions: "Does this reply clearly say the lantern was lit and stayed at the starting place given in state.place when the visitor went outside? Require the location in this reply. Fail if it implies the visitor took the lantern.",
        },
      },
    });
    location.gate(0.6);
  },
});
