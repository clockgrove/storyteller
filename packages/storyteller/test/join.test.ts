import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";

import { table } from "../extension/lib/table.ts";
import { readAnswer, type Json } from "../extension/lib/world.ts";
import { from, savedState, slack } from "./fake-world.ts";
import { missingPostgres, world } from "./local-world.ts";

test("a friend admitted without a view gets the welcome, spends the code and joins the roster", {
  skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed",
}, async t => {
  const { url } = await world(t, async () => new Response());
  const entries = new Map<string, string>();
  const config = { url, secret: "a secret of the owner's own", store: {
    get: async (key: string) => entries.get(key),
    set: async (key: string, value: string) => entries.set(key, value),
  } };
  const players = table(() => config, savedState());
  let turn = 0;
  const ctx = (id: string) => from(slack(id), turn++, id);
  await players.start(ctx("ada"), "Ada");
  async function invite() {
    const { forward } = await players.invite(ctx("ada"));
    return String(forward).match(/Invitation: (\S+)/)![1]!;
  }

  // Let the engine admit Bo, then make only the observation unavailable.
  const call = Client.prototype.callTool;
  const reason = "The clock is catching up.";
  const observation = t.mock.method(Client.prototype, "callTool", async function (this: Client, ...args: Parameters<typeof call>) {
    const result = await call.apply(this, args);
    if (args[0].name !== "play_join") return result;
    const answer = readAnswer(result as Json);
    delete answer.may;
    answer.unobserved = { ok: false, error: "observation_failed", reason };
    return { content: [{ type: "text", text: JSON.stringify(answer) }], structuredContent: answer };
  });
  const code = await invite();
  const joined = await players.join(ctx("bo"), code, "Bo");
  observation.mock.restore();
  assert.deepEqual([joined.error, joined.reason], ["unobserved", reason]);
  assert.equal(((await players.call("look", {}, ctx("bo"))).now as Json).place, "Lighthouse hall");

  await t.test("Bo gets the full welcome in the join reply", () => {
    assert.deepEqual(joined.tellThemFirst, {
      ai: "An AI runs this world and tells its story.",
      alsoInThisGame: ["Ada"],
      othersSee: "A guest name chosen by the world, and, when in the same place, what they do and say there and when they come and go. Not what they write here.",
    });
  });
  await t.test("the next friend hears about Bo", async () => {
    const next = await players.join(ctx("cy"), await invite(), "Cy");
    assert.deepEqual((next.tellThemFirst as Json).alsoInThisGame, ["Ada", "Bo"]);
  });
  await t.test("another friend cannot reuse Bo's code", async () => {
    const reused = await players.join(ctx("dee"), code, "Dee");
    assert.equal(reused.error, "invitation-refused");
    assert.match(String(reused.reason), /already used/);
  });
});
