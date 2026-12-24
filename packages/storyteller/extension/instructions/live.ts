import { defineDynamic, defineInstructions } from "eve/instructions";

import extension from "../extension.ts";
import { liveRules } from "../lib/live-rules.ts";

/** How to tell a live world, for a storyteller whose owner points it at one. */
export default defineDynamic(() => (extension.config.live ? defineInstructions({ content: liveRules }) : null));
