import { test } from "node:test";

import { check, play } from "./social.ts";

const story = process.argv[2];
if (story !== "friends" && story !== "town") throw new Error("Choose friends or town");

test(story, async t => {
  if (!process.env.AI_GATEWAY_API_KEY && !process.env.VERCEL_OIDC_TOKEN) {
    throw new Error("Set AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN in template/.env.local");
  }
  const run = await play(t, story, "openai/gpt-6.1-terra-fast").catch(() => {
    // Provider errors can contain the entire request, including a forwarded invitation.
    throw new Error("Could not finish the story. Check local world prerequisites and AI Gateway access.");
  });
  check(run);
});
