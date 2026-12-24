import { defineDynamic, defineInstructions } from "eve/instructions";

import extension from "../extension.js";
import { rulesInstructions, worldRules } from "../lib/world.ts";

/** The world's own rules for storytellers, passed on as the world gives them, or word that they could not be read. */
export default defineDynamic(async (ctx) => {
  const rules = await ctx
    .memo(ctx.session.id, async () => {
      const given = await worldRules(extension.config.url);
      // Not remembered, so the next turn asks the world again.
      if (given === undefined) throw new Error("The world could not be reached.");
      return given;
    })
    .catch(() => undefined);
  const content = rulesInstructions(rules);
  return content ? defineInstructions({ content }) : null;
});
