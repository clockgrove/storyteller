import { helpFor } from "@clockgrove/storyteller/media";
import type { ChannelEventContext } from "eve/channels";

import { invitationIn } from "./invitation.ts";
export { invitationIn } from "./invitation.ts";
import { call, type SessionView } from "eve/events";

import { troubleEvents } from "./trouble.ts";

interface Settled {
  readonly data: { readonly callId: string };
}
interface Place {
  readonly session: ChannelEventContext["session"];
  readonly channel: { readonly thread?: { post(text: string): Promise<unknown> } | null };
  readonly view: SessionView;
}

/** Posts an invitation as a message of its own, in the chat of the player who asked for it and nowhere else. */
export const inviteEvents = {
  async "call.settled"({ data }: Settled, { channel, view, session }: Place) {
    const tool = call(view, data.callId);
    const output = tool?.output;
    if (output && typeof output === "object" && "helpTicket" in output && typeof output.helpTicket === "string") {
      const help = helpFor(output.helpTicket, process.env.STORYTELLER_SECRET, session.auth.current, session.id);
      if (help) await channel.thread?.post(help);
    }
    const invitation = invitationIn(tool);
    if (invitation) await channel.thread?.post(invitation);
  },
};

/** A texting channel's `events`. */
export const textingEvents = { ...troubleEvents, ...inviteEvents };
