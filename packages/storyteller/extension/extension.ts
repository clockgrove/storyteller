import { defineExtension } from "eve/extension";
import { z } from "zod";

export default defineExtension({
  config: z.object({
    /** The world's MCP address, such as https://cave.clockgrove.dev/mcp. */
    url: z.url(),
  }),
});
