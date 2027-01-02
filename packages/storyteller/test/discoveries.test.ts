import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";

import { newThread, type Slot } from "../extension/lib/game.ts";
import { actLive, enter, lookLive } from "../extension/lib/live.ts";
import type { Json } from "../extension/lib/world.ts";

const stone = { id: "visitor-object-3", name: "humming stone" };

/** Stand-in MCP world. Even after a discovery the dark look lists nothing. */
async function cave(t: TestContext, outcome: (action: Json) => Json, things: Json[] = [], offers: Json[] = []) {
  const actions: Json[] = [];
  const place = { id: "cave.shingle", name: "Shingle", description: "It is dark." };
  const inventory: string[] = [];
  const view = { place, things, inventory, light: "dark" };
  let separateLook = false;
  const server = createServer(async (request, response) => {
    if (request.method !== "POST") return void response.writeHead(405).end();
    let body = "";
    for await (const chunk of request) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    const send = (result: Json) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    };
    if (method === "initialize") {
      return send({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "cave", version: "1" } });
    }
    const value: Json = {
      token: "guest-pass", personaId: "guest-one", look: view,
      may: { act: [...offers, { kind: "listen" }, { kind: "search" }, { kind: "wait" }, { kind: "attempt" }], inputs: [{ kind: "carry" }] },
    };
    if (params.name === "play_act") {
      const action = params.arguments.action;
      actions.push(action);
      value.outcome = outcome(action);
      if (separateLook) delete value.look;
    }
    send({ content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  let thread = newThread();
  const slot: Slot = { get: () => thread, update(change) { thread = change(thread); } };
  await enter(url, slot);
  const act = (...words: string[]) => actLive(url, slot, words.map(doIt => ({ do: doIt })));
  const look = () => lookLive(url, slot);
  return { act, look, actions, place, inventory, view, separateLook() { separateLook = true; } };
}

test("touching the shingle in an attempt reports every find in that step", async t => {
  const world = await cave(t, () => ({
    status: "committed", placeId: "cave.shingle", found: [stone, { id: "visitor-object-4", name: "shell" }],
  }));
  const answer = await world.act("try: feel the shingle");
  assert.deepEqual(world.actions, [{ kind: "attempt", text: "feel the shingle" }]);
  assert.deepEqual(answer.steps, [{ did: "try: feel the shingle", found: ["humming stone", "shell"] }]);
  assert.doesNotMatch(JSON.stringify(answer), /visitor-object/);
});

test("listen finds the humming stone in the dark and grab that stone takes it", async t => {
  const world = await cave(t, action => {
    if (action.kind === "listen") return { status: "committed", placeId: "cave.shingle", found: [stone] };
    if (action.kind === "carry" && action.act === "pickup" && action.thingId === stone.name) {
      world.inventory.push(stone.id);
      return { status: "committed" };
    }
    return { status: "refused", reason: "You cannot take that." };
  });
  const heard = await world.act("listen");
  assert.deepEqual(heard.steps, [{ did: "listen", found: ["humming stone"] }]);
  assert.ok(((heard.now as Json).canDo as string[]).includes("take humming stone"));
  const dark = await world.look();
  assert.equal((dark.now as Json).here, undefined);
  // The storyteller answers “grab that stone” with the take choice from the tool.
  const take = ((dark.now as Json).canDo as string[]).find(label => label.startsWith("take "));
  assert.equal(take, "take humming stone");
  const grabbed = await world.act(take);
  assert.deepEqual(world.actions, [{ kind: "listen" }, { kind: "carry", act: "pickup", thingId: "humming stone" }]);
  assert.deepEqual(grabbed.steps, [{ did: take }]);
  assert.deepEqual((grabbed.now as Json).carrying, ["humming stone"]);
  world.inventory.length = 0;
  const after = await world.look();
  assert.doesNotMatch(JSON.stringify(after), /humming stone/);
  assert.doesNotMatch(JSON.stringify([heard, dark, grabbed, after]), /visitor-object-3/);
});

test("a refused pickup keeps the humming stone, leaving and returning forgets all finds", async t => {
  const world = await cave(t, action => action.kind === "search"
    ? { status: "committed", found: [stone, { id: "visitor-object-4", name: "shell" }] }
    : { status: "refused", reason: "Too heavy." });
  assert.deepEqual((await world.act("search")).steps, [{ did: "search", found: ["humming stone", "shell"] }]);
  const refused = await world.act("take humming stone");
  assert.deepEqual(refused.steps, [{ tried: "take humming stone", refused: "Too heavy." }]);
  assert.deepEqual(((refused.now as Json).canDo as string[]).filter(label => label.startsWith("take ")), ["take humming stone", "take shell"]);
  world.place.id = "cave.other";
  assert.doesNotMatch(JSON.stringify(await world.look()), /stone|shell/);
  world.place.id = "cave.shingle";
  assert.doesNotMatch(JSON.stringify(await world.look()), /stone|shell/);
});

test("act feedback includes the world's words and save result without private handles", async t => {
  const world = await cave(t, action => action.kind === "wait"
    ? { status: "committed", text: "A bell rings.", reason: "The tide turned.", saved: false, id: "private-id" }
    : { status: "refused", reason: "Try later.", confirm: "private", confirmation: "private", correction: "private", undoId: "private" });
  assert.deepEqual((await world.act("wait")).steps, [{ did: "wait", told: "A bell rings.", reason: "The tide turned.", saved: false }]);
  assert.deepEqual((await world.act("listen")).steps, [{ tried: "listen", refused: "Try later." }]);
});

test("Invented action reaches play_act with every field intact", async t => {
  const offer = { kind: "glimmerize", target: stone.id, intensity: 3, options: { echo: false } };
  const world = await cave(t, () => ({ status: "committed" }), [stone], [offer]);
  const shown = await world.look();
  const label = ((shown.now as Json).canDo as string[]).find(choice => choice === "glimmerize humming stone");
  assert.ok(label);
  const answer = await world.act(label);
  assert.deepEqual(world.actions, [offer]);
  assert.deepEqual(answer.steps, [{ did: label }]);
  assert.doesNotMatch(JSON.stringify([shown, answer]), /visitor-object/);
});

test("Unseen descent lets the dark world explain why the way cannot be taken", async t => {
  const world = await cave(t, action => ({
    status: "refused", code: "no-exit",
    reason: action.exit === "down" ? "It is too dark to see." : "There is no way through there.",
  }));
  const answer = await world.act("go down");
  assert.deepEqual(world.actions, [{ kind: "go", exit: "down" }]);
  assert.deepEqual(answer.steps, [{ tried: "go down", refused: "It is too dark to see." }]);
  assert.doesNotMatch(JSON.stringify(answer), /no way/i);
});

test("Travel phrases that are not directions stay unmatched", async t => {
  const world = await cave(t, () => ({ status: "committed" }), [], [{ kind: "go", exit: "down" }]);
  for (const words of ["go back", "go inside", "go down the stairs", "go through the arch"]) {
    assert.deepEqual((await world.act(words)).steps, [{ unmatched: words, at: "Shingle" }]);
  }
  assert.deepEqual(world.actions, []);
  await world.act("go northeast");
  assert.deepEqual(world.actions, [{ kind: "go", exit: "northeast" }]);
});

test("dark departures remember the floor within and across acts", async t => {
  for (const split of [false, true]) {
    const lamp = { id: "item-1", name: "lamp", lit: true };
    const world = await cave(t, action => {
      if (action.act === "drop") world.inventory.pop();
      if (action.kind === "extinguish") {
        world.view.light = "dark";
        world.view.things.length = 0;
      }
      if (action.kind === "go") world.place.id = "outside";
      return { status: "committed" };
    }, [lamp], [{ kind: "extinguish", target: lamp.id }, { kind: "go", exit: "up" }]);
    world.view.light = "illuminated";
    world.inventory.push(lamp.id);
    const use = ["drop lamp", "extinguish lamp"];
    if (split) await world.act(...use);
    const result = await world.act(...(split ? [] : use), "go up");
    assert.deepEqual((result.steps as Json[]).at(-1)?.leftBehind, { place: "Shingle", things: ["lamp"] });
  }
});

test("a find consumed in the light does not stay behind", async t => {
  const berry = { id: "fruit", name: "berry" };
  const world = await cave(t, action => {
    if (action.kind === "search") return { status: "committed", found: [berry] };
    if (action.kind === "eat") world.view.things.pop();
    if (action.kind === "go") world.place.id = "outside";
    return { status: "committed" };
  }, [berry], [{ kind: "eat", target: berry.id }, { kind: "go", exit: "up" }]);
  world.view.light = "ambient";
  const result = await world.act("search", "eat berry", "go up");
  const move = (result.steps as Json[])[2]!;
  assert.equal(move.did, "go up");
  assert.equal(move.leftBehind, undefined);
});

test("exit names and partial words do not select belongings", async t => {
  const things = ["stairs", "key", "monkey"].map(name => ({ id: name, name }));
  const world = await cave(t, action => {
    if (action.kind === "go") {
      world.place.id = "outside";
      things.length = 0;
    }
    return { status: "committed" };
  }, things, [{ kind: "go", exit: "stairs" }]);
  world.view.light = "ambient";
  const result = await world.act("examine monkey", "go stairs");
  assert.deepEqual((result.steps as Json[])[1]!.leftBehind, { place: "Shingle", things: ["monkey"] });
});

test("dropping in darkness survives a separate look", async t => {
  const world = await cave(t, action => {
    if (action.act === "drop") {
      world.inventory.pop();
      world.view.things.pop();
    }
    if (action.kind === "go") world.place.id = "outside";
    return { status: "committed" };
  }, [stone], [{ kind: "go", exit: "up" }]);
  world.inventory.push(stone.id);
  world.separateLook();
  await world.act("drop humming stone");
  const result = await world.act("go up");
  assert.deepEqual((result.steps as Json[])[0]!.leftBehind, { place: "Shingle", things: ["humming stone"] });
});

test("unexpected darkness gives no evidence that a lamp stayed", async t => {
  const lamp = { id: "item-1", name: "lamp", lit: false };
  const world = await cave(t, action => {
    if (action.kind === "light") lamp.lit = true;
    if (action.kind === "go") world.place.id = "outside";
    return { status: "committed" };
  }, [lamp], [{ kind: "light", target: lamp.id }, { kind: "go", exit: "up" }]);
  world.view.light = "ambient";
  assert.deepEqual((await world.act("light lamp")).steps, [{ did: "light lamp" }]);
  // Another player takes the light away between acts.
  world.view.things.pop();
  world.view.light = "dark";
  const move = ((await world.act("go up")).steps as Json[])[0]!;
  assert.equal(move.did, "go up");
  assert.equal(move.leftBehind, undefined);
});

test("an unlisted find in the light stays available for pickup", async t => {
  const world = await cave(t, action => {
    if (action.kind === "search") return { status: "committed", found: [stone] };
    if (action.act === "pickup") world.inventory.push(stone.id);
    return { status: "committed" };
  });
  world.view.light = "ambient";
  const result = await world.act("search");
  assert.deepEqual(result.steps, [{ did: "search", found: ["humming stone"] }]);
  assert.ok(((result.now as Json).canDo as string[]).includes("take humming stone"));
  assert.ok((((await world.look()).now as Json).canDo as string[]).includes("take humming stone"));
  const taken = await world.act("take humming stone");
  assert.deepEqual((taken.now as Json).carrying, ["humming stone"]);
});

test("only a discovery in darkness establishes a hidden find at departure", async t => {
  for (const light of ["ambient", "dark"]) {
    const world = await cave(t, action => {
      if (action.kind === "search") return { status: "committed", found: [stone] };
      if (action.kind === "go") world.place.id = "outside";
      return { status: "committed" };
    }, [], [{ kind: "go", exit: "up" }]);
    world.view.light = light;
    await world.act("search");
    world.view.light = "dark";
    const move = ((await world.act("go up")).steps as Json[])[0]!;
    assert.equal(move.did, "go up");
    assert.deepEqual(move.leftBehind, light === "dark" ? { place: "Shingle", things: ["humming stone"] } : undefined);
  }
});
