import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";

import extension from "../extension.ts";
import { mediaFor } from "../lib/card.ts";
import { media } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";

const pictures_and_sound = defineTool({
  description:
    "Turn the pictures or the sound that come with this game off or on, or play the place's sound once, when they ask in any words. Sound \"on\" sends a clip with every message. Asking to hear the place once is `play`, not sound \"on\". Listening for something in the place is `act`. Leave out what they didn't ask about.",
  inputSchema: z.object({
    pictures: z.enum(["on", "off"]).optional(),
    sound: z.enum(["on", "off"]).optional(),
    play: z.boolean().optional().describe("True to send one clip of how the place sounds now."),
  }),
  label: false,
  toModelOutput,
  execute: (wish, ctx) => media(ctx, wish),
});

/** Offered only where a picture or a clip can arrive. */
export default defineDynamic((ctx) => (mediaFor({ ...extension.config, live: true }, ctx.conversation?.channel.kind ?? ctx.channel?.kind) ? { pictures_and_sound } : null));
