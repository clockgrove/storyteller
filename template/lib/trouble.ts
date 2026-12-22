import { session, type SessionView } from "eve/events";

/**
 * What a player reads when the storyteller fails. It never gives the cause: that is for the owner, and
 * eve keeps it in the logs. A failed turn leaves the game where it was. A chat that ended took its game along.
 */
export const CANT_ANSWER = "Sorry, the storyteller can't answer right now. Your game is safe. Please try again in a little while.";
export const CHAT_ENDED = "Sorry, this chat had to stop, and its game stopped with it. Send another message to start a new game.";
export const CHAT_FULL = "This chat has reached its limit, so its game stops here. Send another message to start a new game.";

interface Failed {
  readonly data: { readonly outcome?: string; readonly error?: { readonly code?: string } };
}
interface Place {
  readonly channel: { readonly thread?: { post(text: string): Promise<unknown> } | null };
  readonly view: SessionView;
}

/** For a texting channel's `events`. They replace eve's own notices, which name the cause and an error id. */
export const troubleEvents = {
  async "turn.settled"({ data }: Failed, { channel, view }: Place) {
    // When the whole chat ends, that notice says it all.
    if (data.outcome !== "failed" || session(view).status === "ended") return;
    await channel.thread?.post(CANT_ANSWER);
  },
  async "session.ended"({ data }: Failed, { channel }: Pick<Place, "channel">) {
    if (data.outcome !== "failed") return;
    await channel.thread?.post(data.error?.code === "SESSION_USAGE_LIMIT_REACHED" ? CHAT_FULL : CHAT_ENDED);
  },
};
