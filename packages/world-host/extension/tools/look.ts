import { defineTool } from "eve/tools";
import { z } from "zod";

import { call } from "../lib/thread.ts";

export default defineTool({
  description:
    "Everything about where the player is now: the place, exits, people, and how each thing here or carried looks. Use it to examine something. Takes no turn.",
  inputSchema: z.object({}),
  label: false,
  execute: (_input, ctx) => call("look", {}, ctx),
});
