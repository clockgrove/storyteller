import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { table } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import { from, savedState, slack } from "./fake-world.ts";
import { missingPostgres, world } from "./local-world.ts";

test("two private threads race to the gallery, undo together and return", { skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed" }, async t => {
  const { url } = await world(t, async () => new Response(), true);
  const entries = new Map<string, string>();
  const config = { url, secret: "a secret of the owner's own", store: {
    get: async (key: string) => entries.get(key),
    set: async (key: string, value: string) => entries.set(key, value),
  } };
  function thread(id: string, withStore = true) {
    const players = table(() => withStore ? config : { url }, savedState());
    let n = 0;
    const ctx = () => from(slack(id), n++, id);
    return {
      start: () => players.start(ctx()), invite: () => players.invite(ctx()),
      join: (code: string) => players.join(ctx(), code),
      call: (name: string, args: Json = {}) => players.call(name, args, ctx()),
      act: (...steps: string[]) => players.act(steps.map(doIt => ({ do: doIt })), ctx()),
      news: () => players.news(ctx()),
      guest: () => players.game(ctx()),
    };
  }
  // Drop the first real act response after the world has committed it.
  const fetchWorld = globalThis.fetch;
  const keys: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetchWorld(input, init);
    const params = typeof init?.body === "string" ? JSON.parse(init.body).params : undefined;
    if (params?.name === "play_act") {
      keys.push(params.arguments.key);
      if (keys.length === 1) {
        await response.arrayBuffer();
        throw new TypeError("lost response");
      }
    }
    return response;
  });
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
  assert.equal(keys.length, 2);
  assert.ok(keys[0] && keys[0] === keys[1]);
  const reply = await b.act("say: blue flag");
  assert.equal(Object.keys(reply)[0], "since");
  assert.equal((reply.since as Json[]).filter(item => item.words === "red flag").length, 1);
  const undo = await a.call("undo");
  assert.equal((undo.outcome as Json).code, "agreement-needed");
  assert.equal(((await b.call("look")).undo as Json).needsYou, true);
  assert.equal(((await b.call("undo", { answer: "agree" })).outcome as Json).status, "committed");
  const refused = await a.act("try: turn into a cloud", "say: do not send");
  assert.equal(typeof (refused.steps as Json[])[0]!.refused, "string");
  assert.deepEqual(refused.notDone, ["say: do not send"]);
  assert.doesNotMatch(JSON.stringify((await b.call("look")).since), /do not send/);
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
  const north = (moved.steps as Json[])[1]!;
  assert.equal(typeof north.description, "string");
  const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
  assert.ok(readme.includes(`> **Player** — ${north.did}\n>\n> **Storyteller** — ${north.description}\n`));
  const other = await b.call("recap");
  assert.match(JSON.stringify(other.since), /onward/);
  assert.doesNotMatch(JSON.stringify(other), /gallery only/);
  assert.ok(Array.isArray(other.latest));
  assert.ok(Array.isArray((await a.call("why")).events));
  const ended = (await a.call("games")).ended as Json[];
  assert.equal(ended.length, 1);
  assert.match(JSON.stringify(ended), /win|won/i);
  assert.equal(((await b.call("leave")).outcome as Json).status, "committed");
  const away = thread("bo");
  for (const reply of [await away.act("wait"), await away.call("look"), await away.news()]) {
    assert.equal(reply.error, "left-world");
    assert.match(String(reply.reason), /player left.*return tool/);
    assert.doesNotMatch(String(reply.reason), /start/);
  }
  assert.equal((await away.call("return")).place, "Lighthouse hall");
  assert.equal((await away.guest())?.gameId, owner.gameId);
  assert.equal((await a.start()).error, "confirm-first");
  assert.equal((await a.start()).place, "Lighthouse hall");
  assert.ok((await a.guest())?.gameId !== owner.gameId);

  const inviter = thread("erin", false);
  await inviter.start();
  const message = String((await inviter.invite()).forward);
  assert.match(message, /Anyone with a copy can join, even after you do/);
  const reusable = message.match(/Invitation: (\S+)/)![1]!;
  const shared = (await inviter.guest())!.gameId;
  for (const name of ["cy", "dee"]) {
    const friend = thread(name, false);
    assert.equal((await friend.join(reusable)).place, "Lighthouse hall");
    assert.equal((await friend.guest())?.gameId, shared);
  }
});
