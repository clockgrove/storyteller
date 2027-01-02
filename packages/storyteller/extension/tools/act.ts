import { defineTool } from "eve/tools";
import { z } from "zod";

import { act } from "../lib/thread.ts";
import { toModelOutput } from "../lib/ticket.ts";

export default defineTool({
  description: `Do what the player asked for, in their order. Listening, smelling, touching and other ways of sensing are acts. Say something can't be done only when the world says so in its answer this turn. \`steps\` says what each thing brought and \`now\` is where the player ends up, so there is no need to look afterwards. It stops when a step cannot be completed or queued. In a town it also stops when someone speaks, and \`notDone\` is what is left. \`unmatched\` is a step whose words fit nothing there, so it never reached the world. If you only got a name or an exit wrong, or a \`try\` is \`impossible\` and \`canDo\` now holds what they meant, act again before you reply. If something new came up, tell the player first. Name everything in \`found\`, even in the dark. If they ask to grab it, use “take” and its name from \`canDo\`. \`shown\` is what a photo or recording holds, in words: tell them all of it. \`notTried\` was never sent, so it had no result: do it now, or say you didn't.`,
  inputSchema: z.object({
    steps: z.array(z.object({
      do: z.string().describe(`One of:
- an entry of \`canDo\` or \`alwaysThere\`, word for word
- replace <text>, <option> or <quote> with the player's words. For <answers> use a JSON list of objects with answer and citation. For <orders> use a JSON list of objects with type and payload. Ask for missing information first.
- "go" and any direction, even one out of sight, or "take" and any thing here, even when \`canDo\` lacks it, to hear why not
- "go to" and any place the player has been, however far
- "examine" and anything here, carried or in the description, or "look around": for looking closer, searching or reading. This costs no turn when the scene holds the answer. Otherwise send the player's own words
- "talk to" and any person or thing that seems to have something to say
- "say:" and words to speak aloud, "whisper to NAME:" and words for one guest, or "emote:" and a gesture
- "try:" and the player's own words, for any act without a listed choice. Use their words unchanged, even when they ask as a question`),
      about: z.string().optional().describe('With "talk to", what to ask about. With "go", name any things they asked about that no step names. This never picks them up.'),
    })).min(1),
    leftOut: z.array(z.string()).describe("Anything else they asked for that no step covers, in a few words each. Empty when the steps cover it all."),
  }),
  label: false,
  toModelOutput,
  execute: async ({ steps, leftOut }, ctx) => {
    const told = await act(steps, ctx);
    return leftOut.length > 0 ? { ...told, notTried: leftOut } : told;
  },
});
