import { defineExtension } from "eve/extension";
import { z } from "zod";

import { cardSchema } from "./lib/card.ts";

export default defineExtension({
  config: z.object({
    /** The world's MCP address, such as https://cave.clockgrove.dev/mcp. */
    url: z.url(),
    /**
     * Each channel's card, keyed by its file name in `agent/channels/`, such as `eve` for `eve.ts`.
     * A channel with no card gets the texting card.
     */
    cards: z.record(z.string(), cardSchema).optional(),
  }),
});
