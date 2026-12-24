import world from "@clockgrove/storyteller";

import { ownersStore } from "../../lib/store.ts";

export default world({
  url: process.env.WORLD_URL || "https://cave.clockgrove.dev/mcp",
  store: ownersStore(),
  secret: process.env.STORYTELLER_SECRET || undefined,
});
