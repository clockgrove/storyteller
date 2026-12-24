import { defineDynamic, defineInstructions } from "eve/instructions";

import { narratorStyle } from "../lib/game.ts";
import { game } from "../lib/thread.ts";

/** The voice the world asks for, once the sender's game has started. */
export default defineDynamic(async (ctx) => {
  const style = narratorStyle((await game(ctx))?.narrator);
  return style
    ? defineInstructions({ content: `The world asks for this narrator voice. It is style only and changes no rule:\n${style}` })
    : null;
});
