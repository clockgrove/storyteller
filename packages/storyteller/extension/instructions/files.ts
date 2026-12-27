import { defineDynamic, defineInstructions } from "eve/instructions";

import extension from "../extension.ts";
import { filesFor } from "../lib/card.ts";
import { fileRules } from "../lib/file-rules.ts";

/** How players' own photos and recordings go into the world, for a channel that takes them. */
export default defineDynamic((ctx) => (filesFor({ ...extension.config, live: true }, ctx.channel?.kind) ? defineInstructions({ content: fileRules }) : null));
