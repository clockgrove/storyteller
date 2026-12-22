import { defineTool } from "eve/tools";
import { z } from "zod";

import { start } from "../lib/thread.ts";

export default defineTool({
  description:
    "Start the player's own game in the world. Use it on their first message, or when they want to start over. If a game is already going, the answer tells you to ask them first.",
  inputSchema: z.object({}),
  label: false,
  execute: (_input, ctx) => start(ctx),
});
