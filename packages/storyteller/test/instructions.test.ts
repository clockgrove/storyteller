import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const files = [
  new URL("../extension/instructions/storyteller.md", import.meta.url),
  new URL("../../../template/agent/instructions.md", import.meta.url),
];

// Length, format, app and "one player" words. They belong on a channel's card.
const banned = [
  /\bone player\b/i, /\bthe player\b/i, /\btext(s|ing|ed)\b/i, /\bphone\b/i, /\bSMS\b/i, /\biMessage\b/i, /\bLinq\b/i,
  /\bSlack\b/i, /\bDiscord\b/i, /\bTelegram\b/i, /\bWhatsApp\b/i, /\bbrowser\b/i, /\bweb\b/i, /\bmarkdown\b/i,
  /\bheadings?\b/i, /\blists?\b/i, /\bplain\b/i, /\bblank line\b/i, /\bcharacters\b/i, /\bsentences?\b/i,
  /\bparagraphs?\b/i, /\bshort\s+(reply|replies)\b/i, /\bbrief\b/i, /\babout \d/i,
];

test("the storyteller's instructions hold no length, format, app or one-player wording", () => {
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const word of banned) assert.doesNotMatch(text, word, `${file.pathname} ${word}`);
  }
});
