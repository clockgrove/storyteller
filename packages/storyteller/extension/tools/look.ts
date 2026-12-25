import { defineTool } from "eve/tools";
import { z } from "zod";

import { call } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";

export default defineTool({
  description:
    "Everything about where the player is now: the place, exits, people, and how each thing here or carried looks. Use it after a lost result, or when you no longer have the place. Takes no turn.",
  inputSchema: z.object({}),
  label: false,
  toModelOutput,
  execute: (_input, ctx) => call("look", {}, ctx),
});
