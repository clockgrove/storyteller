import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";

import extension from "../extension.ts";
import { call } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";
import { listTools } from "../lib/world.ts";

export const recap = defineTool({
  description: "The current place, games and most recent things this guest perceived. Use it when you are asked about something you can no longer see here.",
  inputSchema: z.object({}),
  label: false,
  toModelOutput,
  execute: (_input, ctx) => call("recap", {}, ctx),
});

const why = defineTool({
  description: "The cause of the latest perceived event, or the history of something in reach.",
  inputSchema: z.object({ thing: z.string().optional() }),
  label: false,
  toModelOutput,
  execute: (input, ctx) => call("why", input, ctx),
});

const hint = defineTool({
  description: "The world's own hint, when the player asks for help beyond what canDo already answers. Start with nudge. Go further only when they ask for more.",
  inputSchema: z.object({ level: z.enum(["nudge", "pointer", "answer"]) }),
  label: false,
  toModelOutput,
  execute: (input, ctx) => call("hint", input, ctx),
});

export const undo = defineTool({
  description: "Take back the last act on request. Supply answer only for an explicit response to a pending undo question.",
  inputSchema: z.object({ answer: z.enum(["agree", "decline"]).optional() }),
  label: false,
  toModelOutput,
  execute: (input, ctx) => call("undo", input, ctx),
});

const simple = (name: string, description: string) => defineTool({
  description, inputSchema: z.object({}), label: false, toModelOutput,
  execute: (_input, ctx) => call(name, {}, ctx),
});

const tools = {
  recap, why, hint, undo,
  games: simple("games", "How games stand, including scores, endings and invitations."),
  leave: simple("leave", "Leave the world when asked."),
  return: simple("return", "Come back as the same guest after leaving."),
};

/** Offers only the tools this world has. */
export default defineDynamic(async (ctx) => {
  const listed = await ctx
    .memo(ctx.session.id, async () => {
      const names = await listTools(extension.config.url);
      if (!names) throw new Error("The world could not be reached.");
      return names;
    })
    .catch((): string[] => []);
  return Object.fromEntries(Object.entries(tools).filter(([name]) => listed.includes(name === "return" ? "play_join" : "play_" + name)));
});
