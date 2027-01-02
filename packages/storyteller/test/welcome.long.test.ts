import assert from "node:assert/strict";
import { test } from "node:test";

import { table } from "../extension/lib/table.ts";
import { from, savedState, slack } from "./fake-world.ts";
import { missingPostgres, world } from "./local-world.ts";

test("private and live starts show only the public game introduction", {
  skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed",
}, async t => {
  const { url } = await world(t, async () => new Response(), false, undefined, undefined, true);
  for (const live of [false, true]) {
    const players = table(() => ({ url, live }), savedState());
    const reply = await players.start(from(slack("ANN"), 0));
    assert.deepEqual(reply.goals, [{ game: { name: "Race", about: "Race to the gallery." } }], live ? "live" : "private");
  }
});
