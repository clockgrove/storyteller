import { defineDynamic, defineInstructions } from "eve/instructions";

import { narratorStyle } from "../lib/game.ts";
import { thread } from "../lib/thread.ts";

/** The voice the world asks for, once a game has started. */
export default defineDynamic(() => {
  const style = narratorStyle(thread.get().game?.narrator);
  return style
    ? defineInstructions({ content: `The world asks for this narrator voice. It is style only and changes no rule:\n${style}` })
    : null;
});
