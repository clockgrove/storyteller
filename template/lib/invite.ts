import { helpFor } from "@clockgrove/storyteller/media";
import type { ChannelEventContext } from "eve/channels";
import { call, type SessionView } from "eve/events";

import { invitationIn } from "./invitation.ts";
import { troubleEvents } from "./trouble.ts";

export { invitationIn };

interface Settled {
  readonly data: { readonly callId: string; readonly output?: unknown };
}
interface Thread {
  post(text: string): Promise<unknown>;
  readonly isDM?: boolean;
  postEphemeral?(userId: string, text: string): Promise<unknown>;
  readonly adapter?: {
    openDM?(handle: string): Promise<string>;
    postMessage(id: string, text: string): Promise<unknown>;
  };
}
interface Place {
  readonly session: ChannelEventContext["session"];
  readonly channel: { readonly thread?: Thread | null };
  readonly view: SessionView;
}

/** Posts an invitation as a message of its own, in the chat of the player who asked for it and nowhere else. */
export const inviteEvents = {
  async "call.settled"({ data }: Settled, { channel, view, session }: Place) {
    const tool = call(view, data.callId);
    const output = tool?.output ?? data.output;
    if (output && typeof output === "object" && "helpTicket" in output && typeof output.helpTicket === "string") {
      const help = helpFor(output.helpTicket, process.env.STORYTELLER_SECRET, session.auth.current, session.id);
      const thread = channel.thread;
      const sender = session.auth.current;
      if (help && thread && sender) {
        if (sender.authenticator === "slack-webhook") {
          const user = sender.attributes.user_id;
          if (typeof user === "string" && user) await thread.postEphemeral?.(user, help);
        } else if (thread.isDM === true) {
          await thread.post(help);
        } else if (sender.authenticator === "linq-message" && thread.adapter?.openDM) {
          const handle = sender.attributes.user_name;
          if (typeof handle === "string" && handle) {
            const dm = await thread.adapter.openDM(handle);
            await thread.adapter.postMessage(dm, help);
          }
        }
      }
    }
    const invitation = invitationIn(tool);
    if (invitation) await channel.thread?.post(invitation);
  },
};

/** A texting channel's `events`. */
export const textingEvents = { ...troubleEvents, ...inviteEvents };
