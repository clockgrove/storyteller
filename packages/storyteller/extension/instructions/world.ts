import { defineDynamic, defineInstructions } from "eve/instructions";

import extension from "../extension.js";
import { worldRules } from "../lib/world.ts";

/** The world's own rules for storytellers, passed on as the world gives them. */
export default defineDynamic(async (ctx) => {
  const rules = await ctx
    .memo(ctx.session.id, async () => {
      const given = await worldRules(extension.config.url);
      if (given === undefined) throw new Error("The world could not be reached.");
      return given;
    })
    .catch(() => null);
  return rules ? defineInstructions({ content: `The world's own rules for storytellers, as it gives them:\n\n${rules}` }) : null;
});
