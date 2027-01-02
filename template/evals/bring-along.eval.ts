import { defineEval } from "eve/evals";

export default defineEval({
  description: "Taking a lantern along includes a pickup before moving.",
  async test(t) {
    const session = await t.session();
    (await session.send("Can I play the cave game?")).expectOk().requireToolCall("world__start");
    const turn = (await session.send("Light the lantern and take it outside with me.")).expectOk();
    turn.calledTool("world__act", {
      input: (input: unknown) => {
        const { steps } = input as { steps: { do: string }[] };
        return /light .*lantern/i.test(steps[0]?.do ?? "") && /^take .*lantern/i.test(steps[1]?.do ?? "")
          && /^go /i.test(steps[2]?.do ?? "");
      },
      output: (output: unknown) => {
        const { now } = output as { now?: { carrying?: string[] } };
        return now?.carrying?.some(name => /lantern/i.test(name)) ?? false;
      },
    });
  },
});
