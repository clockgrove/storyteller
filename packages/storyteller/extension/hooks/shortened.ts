import { defineHook } from "eve/hooks";

import { thread } from "../lib/thread.ts";

/** When eve shortens a long chat, the model loses the places it was told about, so they are told again. */
export default defineHook({
  events: {
    "context.settled"() {
      thread.update((now) => ({ ...now, known: { ...now.known, described: [] } }));
    },
  },
});
