import { ClientError, SessionFailedError, SessionNotActiveError, TurnFailedError } from "eve/client/errors";

/** What to tell the player, and whether this conversation can still go on. */
export function explain(error: Error): { text: string; over: boolean } {
  if (SessionFailedError.is(error) || TurnFailedError.is(error)) {
    const { code, message, hint } = error.info;
    if (code === "SESSION_USAGE_LIMIT_REACHED") {
      return { text: "This chat has reached its spending limit, so it stops here.", over: true };
    }
    // For the owner: eve names common causes, such as no payment method or a spent budget.
    const cause = code === "MODEL_CALL_FAILED" ? ` The reason given was: ${[message, hint].filter(Boolean).join(" ")}` : "";
    const over = SessionFailedError.is(error);
    return { text: `The storyteller could not answer.${over ? "" : " Your game is safe."}${cause}`, over };
  }
  const gone = ClientError.is(error) && (error.code === "session_expired" || error.status === 404);
  if (gone || (SessionNotActiveError.is(error) && !error.retryable)) return { text: "This chat has ended.", over: true };
  return { text: "That message did not get through. Check your connection and try again.", over: false };
}
