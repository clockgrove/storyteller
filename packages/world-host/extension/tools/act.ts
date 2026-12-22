import { defineTool } from "eve/tools";
import { z } from "zod";

import { act } from "../lib/thread.ts";

export default defineTool({
  description: `Do what the player asked for, in their order. \`steps\` says what each thing brought and \`now\` is where the player ends up, so there is no need to look afterwards. It stops early when something needs the player's attention, and \`notDone\` is what is left. \`unmatched\` is a step whose words fit nothing there, so it never reached the world. If you only got a name or an exit wrong, or a \`try\` is \`impossible\` and \`canDo\` now holds what they meant, act again before you reply. If something new came up, tell the player first.`,
  inputSchema: z.object({
    steps: z.array(z.object({
      do: z.string().describe(`One of:
- an entry of \`canDo\` or \`alwaysThere\`, word for word
- "go" and any exit, or "take" and any thing here, even when \`canDo\` lacks it, to hear why not
- "go to" and any place the player has been, however far
- "examine" and anything here, carried or in the description, or "look around": for looking closer, searching or reading. It costs no turn
- "talk to" and any person or thing that seems to have something to say
- "say:" and words to speak aloud
- "try:" and the player's own words, only for something the list above has no words for. Never for looking, searching or asking`),
      about: z.string().optional().describe('With "talk to" only: what to ask about.'),
    })).min(1),
  }),
  label: false,
  execute: ({ steps }, ctx) => act(steps, ctx),
});
