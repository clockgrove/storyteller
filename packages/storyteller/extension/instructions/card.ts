import { defineDynamic, defineInstructions } from "eve/instructions";

import extension from "../extension.js";
import { cardFor, showCard } from "../lib/card.ts";

/** How to write, from the card of the channel serving this conversation. */
export default defineDynamic((ctx) =>
  defineInstructions({ content: showCard(cardFor(extension.config.cards, ctx.channel?.kind)) }),
);
