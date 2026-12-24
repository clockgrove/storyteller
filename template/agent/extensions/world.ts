import world from "@clockgrove/storyteller";

import { card as eve } from "../channels/eve.ts";

// Each channel's card, under its file name. A channel you add brings its own.
export default world({ url: process.env.WORLD_URL || "https://cave.clockgrove.dev/mcp", cards: { eve } });
