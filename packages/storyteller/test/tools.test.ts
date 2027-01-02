import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { guestTools } from "../extension/lib/world.ts";

test("the extension calls only Clockgrove guest play tools", () => {
  // Clockgrove docs/protocols/mcp/guest-play.md, including opt-in town news.
  assert.deepEqual(guestTools, [
    "news", "play_act", "play_games", "play_hint", "play_invite", "play_join", "play_leave",
    "play_look", "play_recap", "play_start", "play_undo", "play_view_perceptions", "play_why",
  ]);
  const root = new URL("../extension/", import.meta.url);
  for (const path of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!path.endsWith(".ts") || path === "lib/world.ts") continue;
    const source = readFileSync(new URL(path, root), "utf8");
    assert.doesNotMatch(source, /\bcallTool\b|tools\/call|\bshared_\w+/, path);
  }
});
