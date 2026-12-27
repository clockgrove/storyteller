import assert from "node:assert/strict";
import { test } from "node:test";

import { table } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import { from, savedState, slack } from "./fake-world.ts";
import { missingPostgres, world } from "./local-world.ts";

test("two private threads race to the gallery, undo together and return", { skip: missingPostgres }, async t => {
  const { url } = await world(t, async () => new Response(), true);
  const entries = new Map<string, string>();
  const config = { url, secret: "a secret of the owner's own", store: {
    get: async (key: string) => entries.get(key),
    set: async (key: string, value: string) => entries.set(key, value),
  } };
  function thread(id: string) {
    const players = table(() => config, savedState());
    let n = 0;
    const ctx = () => from(slack(id), n++, id);
    return {
      start: () => players.start(ctx()), invite: () => players.invite(ctx()),
      join: (code: string) => players.join(ctx(), code),
      call: (name: string, args: Json = {}) => players.call(name, args, ctx()),
      act: (...steps: string[]) => players.act(steps.map(doIt => ({ do: doIt })), ctx()),
      guest: () => players.game(ctx()),
    };
  }
  const a = thread("ada"), b = thread("bo");
  assert.equal((await a.start()).place, "Lighthouse hall");
  const invitation = await a.invite();
  const code = String(invitation.forward).match(/Invitation: (\S+)/)![1]!;
  assert.equal((await b.join(code)).place, "Lighthouse hall");
  const owner = (await a.guest())!;
  assert.ok(owner.gameId && owner.gameId === (await b.guest())?.gameId);
  assert.ok(owner.token !== (await b.guest())?.token);
  const steps = (value: Json) => (value.steps as Json[]).map(s => s.did);
  assert.deepEqual(steps(await a.act("say: red flag")), ["say: red flag"]);
  const reply = await b.act("say: blue flag");
  assert.equal(Object.keys(reply)[0], "since");
  assert.match(JSON.stringify(reply.since), /red flag/);
  const undo = await a.call("undo");
  assert.equal((undo.outcome as Json).code, "agreement-needed");
  assert.equal(((await b.call("look")).undo as Json).needsYou, true);
  assert.equal(((await b.call("undo", { answer: "agree" })).outcome as Json).status, "committed");
  const started = await a.act("start race");
  assert.deepEqual(steps(started), ["start race"]);
  const offer = ((started.now as Json).canDo as string[]).find(label => label.startsWith("invite "))!;
  assert.ok(offer);
  assert.deepEqual(steps(await a.act(offer)), [offer]);
  assert.deepEqual(steps(await b.act("join game")), ["join game"]);
  assert.equal(((await a.call("games")).playing as Json[]).length, 1);
  const hint = await b.call("hint", { level: "nudge" });
  assert.ok(hint.hint || (hint.outcome as Json)?.status === "refused");
  const moved = await a.act("say: onward", "go north", "say: gallery only");
  assert.deepEqual(steps(moved), ["say: onward", "go north", "say: gallery only"]);
  assert.equal((moved.now as Json).place, "Chart gallery");
  const other = await b.call("recap");
  assert.match(JSON.stringify(other.since), /onward/);
  assert.doesNotMatch(JSON.stringify(other), /gallery only/);
  assert.ok(Array.isArray(other.latest));
  assert.ok(Array.isArray((await a.call("why")).events));
  assert.equal(((await a.call("games")).ended as Json[]).length, 1);
  assert.equal(((await b.call("leave")).outcome as Json).status, "committed");
  assert.equal((await thread("bo").call("return")).place, "Lighthouse hall");
  assert.equal((await a.start()).error, "confirm-first");
  assert.equal((await a.start()).place, "Lighthouse hall");
  assert.ok((await a.guest())?.gameId !== owner.gameId);
});
