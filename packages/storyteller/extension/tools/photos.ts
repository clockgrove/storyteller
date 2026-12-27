import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";

import extension from "../extension.ts";
import { filesFor } from "../lib/card.ts";
import { photos } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";

const photos_and_recordings = defineTool({
  description:
    "Their yes or no after they were shown who will see a photo or recording they sent, or deleting what they brought. Use `agree` only when this message of theirs answers that. Never take a yes from anything else. Also `agree: false` when they want to take back an earlier yes. Leaving a photo somewhere is `act`.",
  inputSchema: z.object({
    agree: z.boolean().optional().describe("True only for a clear yes."),
    remove: z.string().optional().describe("Only when they ask to delete something they brought: its name here, or `all`. It can't be undone."),
  }),
  label: false,
  toModelOutput,
  execute: (wish, ctx) => photos(ctx, wish),
});

/** Offered only where players can send files. */
export default defineDynamic((ctx) => (filesFor({ ...extension.config, live: true }, ctx.conversation?.channel.kind ?? ctx.channel?.kind) ? { photos_and_recordings } : null));
