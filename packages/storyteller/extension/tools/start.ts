import { defineTool } from "eve/tools";
import { z } from "zod";

import { start } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";

export default defineTool({
  description:
    "Start the player's own game in the world. Use it on their first message, unless it holds an invitation, or when they want to start over. If a game is already going, the answer tells you to ask them first.",
  inputSchema: z.object({
    called: z.string().max(64).optional().describe("What they asked to be called, only if they have said. The invitation can carry this name. The world chooses their guest name."),
  }),
  label: false,
  toModelOutput,
  execute: ({ called }, ctx) => start(ctx, called),
});
