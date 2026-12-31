import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";

import { table, type Store } from "../extension/lib/table.ts";
import { isJson, readAnswer, type Json } from "../extension/lib/world.ts";
import { from, savedState, slack } from "./fake-world.ts";
import { missingPostgres, world } from "./local-world.ts";

test("a second app enters the local world whose start answer was lost", {
  skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed",
}, async t => {
  const { url } = await world(t, async () => new Response());
  const entries = new Map<string, string>();
  const store: Store = {
    get: async key => entries.get(key),
    set: async (key, value) => void entries.set(key, value),
  };
  const app = () => table(() => ({ url, store, secret: "test store for starts" }), savedState());
  const turn = (n: number) => from(slack("ANN"), n);

  const worlds: string[] = [];
  const call = Client.prototype.callTool;
  t.mock.method(Client.prototype, "callTool", async function (this: Client, ...args: Parameters<typeof call>) {
    const result = await call.apply(this, args);
    if (args[0].name === "play_start") {
      const { world } = readAnswer(result as Json);
      if (isJson(world) && typeof world.worldId === "string") {
        worlds.push(world.worldId);
        if (worlds.length === 1) throw new Error("Lost the completed start response");
      }
    }
    return result;
  });

  const lost = await app().start(turn(1));
  assert.equal(worlds.length, 1);
  assert.equal(lost.error, "game-opening");
  const next = app();
  assert.equal((await next.start(turn(2))).place, "Lighthouse hall");
  assert.deepEqual(worlds, [worlds[0], worlds[0]]);
  assert.equal((await next.game(turn(3)))?.gameId, worlds[0]);
});
