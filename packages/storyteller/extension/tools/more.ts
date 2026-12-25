import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";

import extension from "../extension.ts";
import { call } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";
import { listTools } from "../lib/world.ts";

const recap = defineTool({
  description: "The whole game so far: what the player did, what people told them, what they carry and their score. Use it when you are asked about something you can no longer see here.",
  inputSchema: z.object({}),
  label: false,
  toModelOutput,
  execute: (_input, ctx) => call("recap", {}, ctx),
});

const why = defineTool({
  description: "The world's own reason for its last refusal, or for the player's score.",
  inputSchema: z.object({ topic: z.enum(["refusal", "score"]) }),
  label: false,
  toModelOutput,
  execute: (input, ctx) => call("why", input, ctx),
});

const hint = defineTool({
  description: "The world's own hint, when the player asks for help. Start with nudge. Go further only when they ask for more.",
  inputSchema: z.object({ level: z.enum(["nudge", "pointer", "answer"]) }),
  label: false,
  toModelOutput,
  execute: (input, ctx) => call("hint", input, ctx),
});

const tools = { recap, why, hint };

/** Offers only the tools this world has. */
export default defineDynamic(async (ctx) => {
  const listed = await ctx
    .memo(ctx.session.id, async () => {
      // These read a private game. A live world has none.
      if (extension.config.live) return [];
      const names = await listTools(extension.config.url);
      if (!names) throw new Error("The world could not be reached.");
      return names;
    })
    .catch((): string[] => []);
  return Object.fromEntries(Object.entries(tools).filter(([name]) => listed.includes(name)));
});
