import { defineTool } from "eve/tools";
import { z } from "zod";

import { call } from "../lib/thread.ts";

export default defineTool({
  description:
    "What the player can see, hear and do now: the place, exits, things, people, what they carry, and the actions the world accepts. Takes no turn.",
  inputSchema: z.object({}),
  label: false,
  execute: (_input, ctx) => call("look", {}, ctx),
});
