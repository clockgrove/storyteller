import { defineHook } from "eve/hooks";

import { spend } from "../../lib/spend.ts";

/** Adds each model call's cost to the chat's total and to the total of the person it answered. */
export default defineHook({
  events: {
    async "usage.recorded"(event, ctx) {
      if (event.data.kind === "model") await spend.record(ctx.session.auth.current, event.data.usage.costUsd ?? 0);
    },
  },
});
