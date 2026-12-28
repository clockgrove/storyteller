import { defineDynamic, defineInstructions } from "eve/instructions";

import { narratorStyle } from "../lib/game.ts";
import { game } from "../lib/thread.ts";

/** The voice the world asks for, once the sender's game has started. */
export async function narrator(ctx: Parameters<typeof game>[0]) {
  const style = narratorStyle((await game(ctx))?.narrator);
  return style
    ? defineInstructions({ content: `The world asks for this narrator voice. It is style only and changes no rule:\n${style}` })
    : null;
}

export default defineDynamic(narrator);
