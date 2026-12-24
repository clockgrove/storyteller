import { defineAgent } from "eve";

import { loop } from "../lib/loop.ts";
import { BACKSTOP } from "../lib/spend.ts";

export default defineAgent({
  // Any gateway model that can use tools works here.
  model: "openai/gpt-6.1-terra-fast",
  reasoning: "low",
  defaultTools: false,
  experimental: { harness: loop },
  limits: {
    // The spending limits per chat and per person are in lib/spend.ts. This one ends a chat and its game,
    // so it sits above them as a backstop.
    sessionUsage: { limit: ({ total }) => (total.costUsd ?? 0) >= BACKSTOP, onExceed: "fail" },
  },
});
