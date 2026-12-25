import world from "@clockgrove/storyteller";

import { WHO } from "../../lib/door.ts";
import { ownersStore } from "../../lib/store.ts";
import { card as eve } from "../channels/eve.ts";

export default world({
  url: process.env.WORLD_URL || "https://cave.clockgrove.dev/mcp",
  // Set WORLD_LIVE=true to let players into the world's shared, live place instead of games of their own.
  live: process.env.WORLD_LIVE === "true",
  // Each channel's card, under its file name. A channel you add brings its own.
  cards: { eve },
  store: ownersStore(),
  secret: process.env.STORYTELLER_SECRET || undefined,
  // Who gets in by text, so a player who invites a friend hears whether the owner must add them first.
  door: WHO,
  // The world's media desk, for pictures and sound on each channel whose card has `media`. Needs the secret.
  desk: process.env.MEDIA_DESK_URL || undefined,
});
