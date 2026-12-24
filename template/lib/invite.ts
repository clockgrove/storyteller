import { call, type SessionView } from "eve/events";

import { troubleEvents } from "./trouble.ts";

interface Settled {
  readonly data: { readonly callId: string };
}
interface Place {
  readonly channel: { readonly thread?: { post(text: string): Promise<unknown> } | null };
  readonly view: SessionView;
}

/**
 * The invitation in a finished tool call, for a player to forward, or null for any other call. It goes by the tool's
 * name: a channel can't import the storyteller's tools, since the storyteller's mount imports the channel's card.
 */
export function invitationIn(tool: { readonly name?: unknown; readonly output?: unknown } | undefined): string | null {
  const { name, output } = tool ?? {};
  if (typeof name !== "string" || !name.endsWith("__invite") || typeof output !== "object" || output === null) return null;
  return "forward" in output && typeof output.forward === "string" ? output.forward : null;
}

/** Posts an invitation as a message of its own, in the chat of the player who asked for it and nowhere else. */
export const inviteEvents = {
  async "call.settled"({ data }: Settled, { channel, view }: Place) {
    const invitation = invitationIn(call(view, data.callId));
    if (invitation) await channel.thread?.post(invitation);
  },
};

/** A texting channel's `events`. */
export const textingEvents = { ...troubleEvents, ...inviteEvents };
