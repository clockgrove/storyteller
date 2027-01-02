import assert from "node:assert/strict";
import { test } from "node:test";

import { table } from "../extension/lib/table.ts";
import { liveWorld } from "./fake-live-world.ts";
import { from, savedState, slack } from "./fake-world.ts";

test("a short opaque guest token plays a move unchanged", async t => {
  const opaque = "cgg_" + "a".repeat(32);
  const world = await liveWorld([], () => opaque);
  t.after(world.close);
  const player = table(() => ({ url: world.url, live: true }), savedState());
  const sender = slack("Ada");
  await player.start(from(sender, 1));
  const reply = await player.act([{ do: "go north" }], from(sender, 2));
  assert.match(JSON.stringify(reply.now), /The Heron/);
  assert.equal(world.calls.find(call => call.name === "play_act")?.arguments.token, opaque);
});
