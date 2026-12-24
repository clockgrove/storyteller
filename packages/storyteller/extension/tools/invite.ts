import { defineTool } from "eve/tools";
import { z } from "zod";

import extension from "../extension.ts";
import { cardFor } from "../lib/card.ts";
import { invite } from "../lib/thread.ts";

/** `forward` is the invitation, for the channel to post as a message of its own. The model is told only that it went out. */
export default defineTool({
  description:
    "Make an invitation to the game they are in, for one friend. It goes out in this chat as a message of its own, and they forward it themselves. It can't be sent to anyone from here.",
  inputSchema: z.object({
    called: z.string().max(64).optional().describe("The name their friend knows them by, only if they have said it."),
    friend: z.string().max(64).optional().describe("The first name or nickname of the friend it is for, only if they have said it. Friends invited later are told it. Never a number or address."),
  }),
  label: false,
  execute: async ({ called, friend }, ctx) => {
    const { invites } = cardFor(extension.config.cards, ctx.conversation?.channel.kind);
    // In a live world there is nothing to invite to, whatever the app can show, and the answer says how a friend gets in.
    if (!invites && !extension.config.live) return { ok: false, error: "no-invitations-here", reason: "This app can't show an invitation. Tell them they can't bring a friend from here." };
    return invite(ctx, called, invites, friend);
  },
  toModelOutput: ({ forward: _forward, ...told }: Record<string, unknown>) => ({ type: "json", value: told as never }),
});
