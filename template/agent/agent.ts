import { defineAgent } from "eve";

import { loop } from "../lib/loop.ts";

export default defineAgent({
  // Any gateway model that can use tools works here.
  model: "openai/gpt-6.1-terra-fast",
  reasoning: "low",
  defaultTools: false,
  experimental: { harness: loop },
  limits: {
    // One conversation stops after this much model use, in US dollars.
    sessionUsage: { limit: ({ total }) => (total.costUsd ?? 0) >= 1, onExceed: "fail" },
  },
});
