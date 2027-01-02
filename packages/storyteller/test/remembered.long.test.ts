import assert from "node:assert/strict";
import { test } from "node:test";

import { newThread, type Slot } from "../extension/lib/game.ts";
import { actLive, enter, lookLive } from "../extension/lib/live.ts";
import type { Json } from "../extension/lib/world.ts";
import { missingPostgres, world } from "./local-world.ts";

function guest(): Slot {
  let thread = newThread();
  return { get: () => thread, update(change) { thread = change(thread); } };
}

test("remembered moves use one request, keep prior news and recover without replaying a move", {
  skip: !process.env.CI && missingPostgres && "PostgreSQL is not installed",
}, async t => {
  const { url } = await world(t, async () => new Response());
  const fetchWorld = globalThis.fetch;
  const calls: string[] = [];
  const keys: string[] = [];
  let lose = false;
  let offline = false;
  let historyOffline = false;
  let interrupt: AbortController | undefined;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const params = typeof init?.body === "string" ? JSON.parse(init.body).params : undefined;
    if (params?.name) calls.push(params.name);
    if (offline && params?.name === "play_act") throw new TypeError("request never delivered");
    if (historyOffline && params?.name === "play_view_perceptions") throw new TypeError("history unavailable");
    const response = await fetchWorld(input, init);
    if (params?.name === "play_act") {
      keys.push(params.arguments.key);
      if (interrupt) {
        await response.arrayBuffer();
        interrupt.abort();
        throw new TypeError("interrupted after delivery");
      }
      if (lose) {
        lose = false;
        await response.arrayBuffer();
        throw new TypeError("lost response");
      }
    }
    return response;
  });
  const player = guest(), other = guest();
  await enter(url, player);
  await enter(url, other);
  const act = (words: string) => actLive(url, player, [{ do: words }]);
  for (const words of ["first", "second"]) await actLive(url, other, [{ do: "say: " + words }]);
  calls.length = 0;
  const moved = await act("go north");
  assert.equal((moved.now as Json).place, "Chart gallery");
  assert.equal(Object.keys(moved)[0], "since");
  assert.deepEqual((moved.since as Json[]).filter(item => item.words).map(item => item.words), ["first", "second"]);
  assert.doesNotMatch(JSON.stringify(moved.steps), /first|second/);
  const counts = [calls.splice(0)];
  for (const words of ["go south", "go north"]) {
    assert.deepEqual((await act(words)).since, []);
    counts.push(calls.splice(0));
  }
  assert.deepEqual(counts, [["play_act"], ["play_act"], ["play_act"]]);

  await act("wait");
  assert.deepEqual(calls.splice(0), ["play_act"]);

  lose = true;
  assert.equal(((await act("go south")).steps as Json[])[0]!.error, "result-lost");
  assert.equal(((await lookLive(url, player)).now as Json).place, "Lighthouse hall");
  assert.deepEqual(calls.splice(0), ["play_act", "play_look", "play_view_perceptions"]);
  assert.ok(keys.at(-1));

  for (const words of ["look around", "examine Lighthouse hall"]) {
    await act(words);
    assert.deepEqual(calls.splice(0), ["play_look"]);
  }
  player.update(thread => ({ ...thread, scene: null }));
  await act("go north");
  assert.deepEqual(calls.splice(0), ["play_look", "play_act"]);

  // Another session moves this guest while the first still remembers the gallery.
  const elsewhere = guest();
  elsewhere.update(() => player.get());
  await actLive(url, elsewhere, [{ do: "go south" }]);
  await actLive(url, other, [{ do: "say: changed" }]);
  calls.length = 0;
  const stale = await act("go up");
  assert.deepEqual(calls, ["play_act", "play_look"]);
  assert.equal((stale.now as Json).place, "Lighthouse hall");
  const step = (stale.steps as Json[])[0]!;
  assert.equal(step.tried, "go up");
  assert.ok(step.refused);
  assert.deepEqual((stale.since as Json[]).filter(item => item.words).map(item => item.words), ["changed"]);

  await actLive(url, other, [{ do: "say: before loss" }]);
  calls.length = 0;
  lose = true;
  const lost = await act("go north");
  assert.equal((lost.steps as Json[])[0]!.error, "result-lost");
  assert.deepEqual(calls, ["play_act"]);
  await actLive(url, other, [{ do: "go north" }]);
  await actLive(url, other, [{ do: "say: after loss" }]);
  calls.length = 0;
  const recovered = await lookLive(url, player);
  assert.deepEqual((recovered.since as Json[]).filter(item => item.words).map(item => item.words), ["before loss", "after loss"]);
  assert.deepEqual(calls.splice(0), ["play_look", "play_view_perceptions"]);
  assert.deepEqual((await lookLive(url, player)).since, []);

  // Even a continuing outage for actions must not block a look or carry out the move later.
  for (const stillOffline of [false, true]) {
    offline = true;
    calls.length = 0;
    assert.equal(((await act("go south")).steps as Json[])[0]!.error, "result-lost");
    assert.deepEqual(calls.splice(0), ["play_act"]);
    offline = stillOffline;
    historyOffline = stillOffline;
    const observed = await lookLive(url, player);
    assert.equal((observed.now as Json).place, "Chart gallery");
    assert.deepEqual(observed.since, []);
    assert.equal(Boolean(observed.missed), stillOffline);
    assert.deepEqual(calls.splice(0), ["play_look", "play_view_perceptions"]);
  }
  offline = false;
  historyOffline = false;
  assert.deepEqual((await lookLive(url, player)).since, []);

  await actLive(url, other, [{ do: "say: before interruption" }]);
  calls.length = 0;
  interrupt = new AbortController();
  const interrupted = await actLive(url, player, [{ do: "go south" }], interrupt.signal);
  interrupt = undefined;
  assert.equal((interrupted.steps as Json[])[0]!.error, "result-lost");
  assert.deepEqual(calls.splice(0), ["play_act"]);
  await actLive(url, other, [{ do: "go south" }]);
  await actLive(url, other, [{ do: "say: during outage" }]);
  calls.length = 0;
  historyOffline = true;
  const pending = await lookLive(url, player);
  assert.ok(pending.missed);
  assert.deepEqual(pending.since, []);
  historyOffline = false;
  const after = await lookLive(url, player);
  assert.equal((after.now as Json).place, "Lighthouse hall");
  assert.deepEqual((after.since as Json[]).filter(item => item.words).map(item => item.words), ["before interruption", "during outage"]);
  assert.deepEqual(calls, ["play_look", "play_view_perceptions", "play_look", "play_view_perceptions"]);
  assert.deepEqual((await lookLive(url, player)).since, []);

  // A saved scene from before journal tracking has already delivered its history.
  player.update(({ newsPosition, lastNews, ...saved }) => saved);
  calls.length = 0;
  lose = true;
  assert.equal(((await act("go north")).steps as Json[])[0]!.error, "result-lost");
  const restored = await lookLive(url, player);
  assert.equal(restored.error, undefined);
  assert.deepEqual(restored.since, []);
  assert.ok(restored.missed);
  assert.deepEqual(calls, ["play_act", "play_look"]);
});
