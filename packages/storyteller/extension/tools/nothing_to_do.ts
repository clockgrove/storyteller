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
    const told = await news(ctx);
    const reply = told.since
      ? "Now reply, and lead with `since`. Nothing else happened, so tell of no other sight, sound or result."
      : "Now reply. Nothing happened in the place, so tell of no new sight, sound or result.";
    return { ...told, because, reply };
  },
});
