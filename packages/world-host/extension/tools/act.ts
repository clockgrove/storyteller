import { defineTool } from "eve/tools";
import { z } from "zod";

import { act } from "../lib/thread.ts";

export default defineTool({
  description: "Do one thing in the world. The answer says what happened and what the player can do next, so there is no need to look afterwards.",
  inputSchema: z.object({
    do: z.string().describe(`One of:
- an entry of the latest \`canDo\`, word for word
- "go" and any listed exit, or "take" and any thing here, even when \`canDo\` lacks it: the world says why not
- "say:" and words to speak aloud
- "try:" and the player's own words, for anything else they want to attempt`),
    about: z.string().optional().describe('With "talk to" only: what to ask about.'),
  }),
  label: false,
  execute: (input, ctx) => act(input, ctx),
});
