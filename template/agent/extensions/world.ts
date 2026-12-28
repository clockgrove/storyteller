import world from "@clockgrove/storyteller";

import { WHO } from "../../lib/door.ts";
import { ownersStore } from "../../lib/store.ts";
import { LIVE, WORLD } from "../../lib/world.ts";
import { card as eve } from "../channels/eve.ts";

export default world({
  url: WORLD,
  live: LIVE,
  // Each channel's card, under its file name. A channel you add brings its own.
  cards: { eve },
  store: ownersStore(),
  secret: process.env.STORYTELLER_SECRET || undefined,
  // Who gets in by text, so a player who invites a friend hears whether the owner must add them first.
  door: WHO,
});
