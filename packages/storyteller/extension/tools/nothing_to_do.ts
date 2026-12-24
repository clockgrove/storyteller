import { defineTool } from "eve/tools";
import { z } from "zod";

import { news } from "../lib/thread.ts";

/** Every reply follows a tool call, so a reply without the world is a choice the model states, not a habit it falls into. */
export default defineTool({
  description:
    "Say that this message needs nothing from the world. Never when they want to do, hear, see, search, touch, read or ask anything there, even if you think you know what would come of it: that is `act`, and only the world knows.",
  inputSchema: z.object({
    because: z.enum(["they are only chatting or asking how to play", "their words fit two or more things", "earlier answers already say it"]),
  }),
  label: false,
  execute: async ({ because }, ctx) => {
    // A live world went on while the player was writing, even when they ask nothing of it.
    const since = await news(ctx);
    return since
      ? { because, ...since, reply: "Now reply. They did nothing just now. Tell only what these answers say went on." }
      : { because, reply: "Now reply. Nothing happened in the place, so tell of no new sight, sound or result." };
  },
});
