import world from "@clockgrove/storyteller";

import { ownersStore } from "../../lib/store.ts";
import { card as eve } from "../channels/eve.ts";

export default world({
  url: process.env.WORLD_URL || "https://cave.clockgrove.dev/mcp",
  // Each channel's card, under its file name. A channel you add brings its own.
  cards: { eve },
  store: ownersStore(),
  secret: process.env.STORYTELLER_SECRET || undefined,
});
