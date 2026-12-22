import { defineTool } from "eve/tools";
import { z } from "zod";

import { call } from "../lib/thread.ts";

const id = z.string().optional();

export default defineTool({
  description: `Take one action in the world. Copy an entry of \`actions\` from the latest look, or use one of these shapes with ids the world returned:
move{exit}; examine|take|pickup|drop|deposit|recall{objectId}; put{objectId,containerId}; use{toolId,targetId,use}; light|put-out|extinguish{target}; listen; touch; wait; talk{characterId,topic?}; say{text}; give{objectId,characterId}; status|inventory{characterId}.
For anything else the player wants to try, use attempt{text,toolId?,targetId?} with their own words as text. Leave out fields the shape does not have.`,
  inputSchema: z.object({
    kind: z.string(),
    exit: id,
    objectId: id,
    containerId: id,
    toolId: id,
    targetId: id,
    target: id,
    characterId: id,
    use: id,
    topic: id,
    text: id,
  }),
  label: false,
  execute: (input, ctx) => {
    // Some models fill unused fields with empty strings, which the world refuses.
    const action = Object.fromEntries(Object.entries(input).filter(([, value]) => value));
    return call("act", { action }, ctx);
  },
});
