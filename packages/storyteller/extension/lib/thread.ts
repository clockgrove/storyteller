import { defineState } from "eve/context";

import extension from "../extension.ts";
import { newKept, table } from "./table.ts";

export const state = defineState("storyteller", newKept);

/** Every player's game in this conversation, played for whoever eve recorded as the sender. */
export const { start, join, invite, act, call, news, away, media, photos, game, shortened } = table(() => extension.config, state);
