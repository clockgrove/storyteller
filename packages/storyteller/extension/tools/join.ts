import { defineTool } from "eve/tools";
import { z } from "zod";

import { join } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";

export default defineTool({
  description:
    "Join a friend's game with the invitation in their message, instead of `start`. If a game of their own is already going, the answer tells you to ask them first.",
  inputSchema: z.object({
    invitation: z.string().describe('All that follows "Invitation:" on that line of their message, exactly, with any names after the code.'),
    called: z.string().max(64).optional().describe("The name they want to go by, only if they gave one."),
  }),
  label: false,
  toModelOutput,
  execute: ({ invitation, called }, ctx) => join(ctx, invitation, called),
});
