import { defineAgent } from "eve";

export default defineAgent({
  // Any gateway model that can use tools works here.
  model: "openai/gpt-6.1-terra",
  reasoning: "low",
  defaultTools: false,
  limits: {
    // One conversation stops after this much model use, in US dollars.
    sessionUsage: { limit: ({ total }) => (total.costUsd ?? 0) >= 1, onExceed: "fail" },
  },
});
