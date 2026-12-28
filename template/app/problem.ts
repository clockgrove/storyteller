import { ClientError, SessionFailedError, SessionNotActiveError, TurnFailedError } from "eve/client/errors";

import { CANT_ANSWER } from "../lib/trouble.ts";

/** What to tell the player, and whether this conversation can still go on. The cause stays in the logs. */
export function explain(error: Error): { text: string; over: boolean } {
  if (SessionFailedError.is(error)) {
    const full = error.info.code === "SESSION_USAGE_LIMIT_REACHED";
    return { text: full ? "This chat has reached its limit, so its game stops here." : "Sorry, this chat had to stop, and its game stopped with it.", over: true };
  }
  if (TurnFailedError.is(error)) return { text: CANT_ANSWER, over: false };
  const gone = ClientError.is(error) && (error.code === "session_expired" || error.status === 404);
  if (gone || (SessionNotActiveError.is(error) && !error.retryable)) return { text: "This chat has ended.", over: true };
  return { text: "That message did not get through. Check your connection and try again.", over: false };
}
