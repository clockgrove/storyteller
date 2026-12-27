import { defineDynamic, defineInstructions } from "eve/instructions";

import extension from "../extension.ts";
import { mediaFor } from "../lib/card.ts";
import { mediaRules } from "../lib/media-rules.ts";

/** How pictures and sound go out, for a channel that sends them. */
export default defineDynamic((ctx) => {
  const shows = mediaFor({ ...extension.config, live: true }, ctx.channel?.kind);
  return shows ? defineInstructions({ content: mediaRules(shows) }) : null;
});
