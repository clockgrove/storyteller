import { defineState } from "eve/context";

import extension from "../extension.ts";
import { newKept, table } from "./table.ts";

/** Every player's game in this conversation, played for whoever eve recorded as the sender. */
export const { start, join, invite, act, call, news, away, media, photos, game, shortened } = table(() => extension.config, defineState("storyteller", newKept));
