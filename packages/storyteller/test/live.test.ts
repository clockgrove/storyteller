import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import extension from "../extension/extension.ts";
import { MOST } from "../extension/lib/live-view.ts";
import { table, type Store } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import { fakeWorld, from, savedState, slack } from "./fake-world.ts";
import { liveWorld, type LiveWorld } from "./fake-live-world.ts";

let world: LiveWorld;
beforeEach(async () => void (world = await liveWorld()));
afterEach(() => world.close());

const cy = slack("CY");
/** The storyteller's side of one conversation. Each call is what it does for one message of the player's. */
function chat(saved = savedState(), sender = cy) {
  const players = table(() => ({ url: world.url, live: true }), saved);
  let turn = 0;
  return {
    start: () => players.start(from(sender, turn++)),
    act: (...wishes: string[]) => players.act(wishes.map((wish) => ({ do: wish })), from(sender, turn++)),
    look: () => players.call("look", {}, from(sender, turn++)),
    chatter: () => players.news(from(sender, turn++)),
  };
}
const sent = () => world.calls.filter(({ name }) => name !== "play_look" && name !== "play_join")
  .map(({ name, arguments: { token, key, ...args } }) => ({ name, ...args }));
const step = (told: Json, at = 0) => (told.steps as Json[])[at]!;

test("someone speaks to the player and moves on before the reply: the answer tells it as past, and says nothing to an empty place", async () => {
  const ann = world.person("Ann");
  const player = chat();
  assert.deepEqual((await player.start()).people, ["Ann"]);

  ann.whispers(world.guests[0]!, "Meet me at the Heron. Will you come?");
  ann.goes("north");
  const told = await player.act("whisper to Ann: Yes, I will.");

  assert.deepEqual(told.since, [
    { who: "Ann", words: "Meet me at the Heron. Will you come?", toThemAlone: true, outOfSight: true },
    { what: "Ann left Market square." },
  ]);
  assert.equal(step(told).notInSight, "Ann");
  assert.deepEqual(sent(), [], "the words were not said to a place she had left");
  assert.equal((told.now as Json).people, "nobody else in sight");
  assert.ok(!JSON.stringify((told.now as Json).canDo).includes("Ann"), "and speaking to her is not offered");

  // The world went on, so the player can go after her, and there she hears them.
  const found = await player.act("go to The Heron", "whisper to Ann: Yes, I will.");
  assert.deepEqual(found.since, []);
  assert.equal(step(found).place, "The Heron");
  assert.deepEqual(sent(), [{ name: "play_act", action: { kind: "go", exit: "north" } }, { name: "play_act", action: { kind: "whisper", personId: ann.id, text: "Yes, I will." } }]);
  assert.equal(step(found, 1).did, "whisper to Ann: Yes, I will.");
});

test("someone who leaves in the instant between the look and the words is told as gone too", async () => {
  const ann = world.person("Ann");
  const player = chat();
  await player.start();
  world.next.push({ tool: "play_act", what: "before", then: () => ann.goes("north") });
  const told = await player.act("whisper to Ann: Wait!", "wait");
  assert.match(String(step(told).refused), /no longer in sight/);
  assert.deepEqual(step(told).meanwhile, [{ what: "Ann left Market square." }]);
  assert.deepEqual([(told.now as Json).people, told.notDone], ["nobody else in sight", ["wait"]]);
});

test("a player joins a live world as a guest over /mcp, and is told what is happening where they are", async () => {
  world.person("Ann");
  const told = await chat().start();
  assert.match(world.url, /\/mcp$/);
  assert.deepEqual(world.calls, [{ name: "play_join", arguments: {} }], "as a guest, with no credential and no private game");
  assert.deepEqual(told, {
    since: [], howTo: "Look around, wait, or greet everyone.", place: "Market square", description: "Stalls around a dry fountain.",
    exits: ["north (to The Heron)"], here: ["fountain: Dry, with a coin in it."], people: ["Ann"],
    canDo: ["go north", "say to Ann", "whisper to Ann"], alwaysThere: ["say:", "emote:", "try:", "wait"],
  });
});

test("a world that lets no guests in says so in its own words", async () => {
  world.open = false;
  assert.deepEqual(await chat().start(), { ok: false, error: "not-let-in", reason: "This world does not let guests join its shared space." });
});

test("what went on comes first, then the act in the place as it is now, then what went on meanwhile", async () => {
  const [ann, bo] = [world.person("Ann"), world.person("Bo", "inn")];
  const player = chat();
  await player.start();
  ann.says("Fresh bread!");
  ann.emotes("waves");
  bo.goes("south");
  world.next.push({ tool: "play_act", what: "before", then: () => bo.says("Not so loud.") });
  const told = await player.act("say: Good morning!", "go north");
  assert.deepEqual(told.since, [{ who: "Ann", words: "Fresh bread!" }, { who: "Ann", does: "waves" }, { what: "Bo moved into Market square." }]);
  assert.deepEqual(told.steps, [{ did: "say: Good morning!", meanwhile: [{ who: "Bo", words: "Not so loud." }] }]);
  assert.deepEqual(told.notDone, ["go north"], "someone spoke, so the player can think again");
  assert.deepEqual((told.now as Json).people, ["Ann", "Bo"]);
  assert.deepEqual(world.calls.map(({ name }) => name), ["play_join", "play_look", "play_act"], "it looked before it acted");
  // Told once: the next message brings only what is new.
  assert.deepEqual((await player.act("wait")).since, []);
});

test("a message that asks nothing of the world still hears what went on", async () => {
  const ann = world.person("Ann");
  const player = chat();
  await player.start();
  ann.says("Are you all right?");
  ann.goes("north");
  const told = await player.chatter();
  assert.deepEqual(told.since, [{ who: "Ann", words: "Are you all right?", outOfSight: true }, { what: "Ann left Market square." }]);
  assert.equal((told.now as Json).people, "nobody else in sight");
});

test("people who live there answer, and what the world refuses is told in its words", async () => {
  const player = chat();
  await player.start();
  const told = await player.act("go north", "talk to Marta: Is the river road open?");
  assert.deepEqual(step(told, 1), { did: "talk to Marta: Is the river road open?", said: [{ who: "Marta", words: "The river road is shut." }] });
  assert.deepEqual(await player.act("go up").then(step), { tried: "go up", refused: "There is no way through there." });
  assert.deepEqual(await player.act("go south", "try: pick up the coin").then((back) => step(back, 1)), { did: "try: pick up the coin", told: "The coin is stuck fast." });
  assert.match(String(step(await player.act("try: fly")).impossible), /more than can be done/);
  assert.match(String(step(await player.act("examine fountain")).looks), /coin/);
  assert.match(String(step(await player.act("say to Marta: Thanks")).note), /not in sight/);
});

test("a quiet player is the world's to rule on: the storyteller sends nothing, and tells what the world says", async () => {
  // This world takes a quiet guest indoors after an hour, and out of the place after a day.
  world.rule = (guest, minutes) => {
    if (minutes >= 60 && guest.at === "square") world.move(guest, "inn");
    if (minutes >= 1440) world.move(guest, null);
  };
  const player = chat();
  await player.start();
  const { token } = world.guests[0]!;
  world.calls.length = 0;
  world.pass(30);
  assert.equal((await player.look()).now && ((await player.look()).now as Json).place, "Market square");
  world.calls.length = 0;
  world.pass(90);
  assert.deepEqual(world.calls, [], "nothing is sent for a player who is quiet");
  const moved = await player.act("wait");
  assert.equal((moved.now as Json).place, "The Heron");

  // Taken out of the place, the player is told so, and stays out until they ask to go back.
  world.pass(1440);
  world.calls.length = 0;
  assert.equal((await player.look()).error, "sent-away");
  assert.equal((await player.chatter()).error, "sent-away");
  assert.deepEqual(world.calls.map(({ name }) => name), ["play_look", "play_look"]);
  // Then the same guest asks the world, and goes where the world puts them.
  world.calls.length = 0;
  const back = await player.start();
  assert.deepEqual(world.calls, [{ name: "play_look", arguments: { token } }, { name: "play_join", arguments: { token } }]);
  assert.match(String(back.letBackIn), /taken them out/);
  assert.deepEqual([back.place, back.alreadyHere], ["Market square", undefined]);
  assert.equal(world.guests.length, 1);

  // When the world says no, that is the answer, and the guest is kept for another day.
  world.pass(1440);
  world.readmits = false;
  assert.deepEqual(await player.start(), { ok: false, error: "not-let-in", reason: "The gate is shut for the night." });
  world.readmits = true;
  assert.equal((await player.start()).place, "Market square");
  assert.equal(world.guests.length, 1);
});

test("a guest the world took out is told so, and their words are not said anywhere", async () => {
  const bo = world.person("Bo");
  world.rule = (guest, minutes) => void (minutes >= 1440 && world.move(guest, null));
  const player = chat();
  await player.start();
  await player.act("go north");
  world.pass(1440);
  world.calls.length = 0;
  const told = await player.act("say: Marta, here is my secret.", "wait");
  assert.deepEqual([told.error, told.notDone], ["sent-away", ["say: Marta, here is my secret.", "wait"]]);
  assert.deepEqual(world.calls.map(({ name }) => name), ["play_look"], "no way back in was asked for, and nothing was said");
  assert.equal(world.guests[0]!.at, null);

  // Asked back in, they hear that they had been out, and only new words are said.
  assert.match(String((await player.start()).letBackIn), /taken them out/);
  assert.deepEqual(sent(), []);
  assert.equal(step(await player.act("whisper to Bo: Hello.")).did, "whisper to Bo: Hello.");
  assert.deepEqual(sent(), [{ name: "play_act", action: { kind: "whisper", personId: bo.id, text: "Hello." } }]);

  // Taken out in the instant between the look and the words, it is the same.
  world.calls.length = 0;
  world.next.push({ tool: "play_act", what: "before", then: () => world.move(world.guests[0]!, null) });
  const cut = await player.act("say: Anyone?", "wait");
  assert.match(String(step(cut).refused), /not done/);
  assert.deepEqual([(cut.now as Json).error, cut.notDone], ["sent-away", ["wait"]]);
  assert.deepEqual(world.calls.map(({ name }) => name), ["play_look", "play_act"]);
});

test("a world with no rule for quiet players keeps them where they are, however long", async () => {
  const player = chat();
  await player.start();
  world.pass(60 * 24 * 300);
  world.calls.length = 0;
  const told = await player.act("say: Still here.");
  assert.deepEqual([(told.now as Json).place, world.guests.length], ["Market square", 1]);
  assert.deepEqual(world.calls.map(({ name }) => name), ["play_look", "play_act"]);
});

test("a guest the world no longer knows is told so, and comes in as a new one only by the start tool", async () => {
  const player = chat();
  await player.start();
  world.guests[0]!.token = "replaced";
  assert.equal((await player.act("wait")).error, "guest-gone");
  assert.equal(world.guests.length, 1);
  const again = await player.start();
  assert.match(String(again.newGuest), /new guest/);
  assert.equal(world.guests.length, 2);
  assert.equal((await player.start()).alreadyHere, true, "starting again is not starting over");
  assert.equal(world.guests.length, 2);
});

test("a player who returns gets a short catch-up of what they could know", async () => {
  const [ann, bo] = [world.person("Ann"), world.person("Bo", "inn")];
  const player = chat();
  await player.start();
  const me = world.guests[0]!;
  ann.whispers(me, "The key is under the fountain.");
  for (let n = 1; n <= 30; n++) ann.says(`Bread, ${n} left!`);
  for (let n = 0; n < 10; n++) ann.goes(n % 2 ? "south" : "north");
  bo.says("Nobody in the square can hear this.");
  me.missed = true;
  world.pass(600);
  const told = await player.look();
  const since = told.since as Json[];
  assert.equal(since.length, MOST);
  assert.deepEqual(since[0], { who: "Ann", words: "The key is under the fountain.", toThemAlone: true }, "what was said to them is kept");
  assert.deepEqual(since.at(-1), { who: "Ann", words: "Bread, 30 left!" }, "with the newest of the rest");
  assert.equal(told.leftOut, 41 - MOST);
  assert.deepEqual(told.missed, ["Some of what happened here passed you by."]);
  assert.ok(!JSON.stringify(told).includes("Nobody in the square"), "and nothing they could not have heard");
});

test("a pending talk repeats the exact keyed request and returns the resident's answer", async () => {
  const player = chat();
  await player.start();
  await player.act("go north");
  world.calls.length = 0;
  world.next.push({ tool: "play_act", what: "pending-talk" });
  const ask = "talk to Marta: Is the river road open?";
  const told = await player.act(ask);
  const calls = world.calls.filter(({ name }) => name === "play_act");
  assert.equal(calls.length, 2);
  assert.equal(typeof calls[0]!.arguments.key, "string");
  assert.deepEqual(calls[1], calls[0]);
  assert.deepEqual(step(told), { did: ask, said: [{ who: "Marta", words: "The river road is shut." }] });
});

test("unobserved actions preserve news and completed steps and explain why play stopped", async () => {
  const ann = world.person("Ann");
  const player = chat();
  world.next.push({ tool: "play_join", what: "unobserved" });
  const reason = "The clock is catching up.";
  assert.equal((await player.start()).reason, reason);
  ann.says("Good morning!");
  world.next.push({ tool: "play_look", what: "unobserved" });
  const blocked = await player.act("say: Hello!");
  assert.deepEqual(blocked.since, [{ who: "Ann", words: "Good morning!" }]);
  assert.deepEqual([blocked.error, blocked.reason, blocked.notDone], ["unobserved", reason, ["say: Hello!"]]);
  assert.deepEqual(sent(), []);

  world.next.push({ tool: "play_act", what: "unobserved" });
  const stopped = await player.act("go north", "wait");
  assert.equal(step(stopped).did, "go north");
  assert.deepEqual(stopped.now, { ok: false, error: "unobserved", reason });
  assert.deepEqual(stopped.notDone, ["wait"]);
  assert.equal(sent().length, 1);
  assert.equal(step(await player.act("wait")).did, "wait");
});

test("a slow pending turn finishes with the retry token after 20 seconds", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const player = chat();
  await player.start();
  world.next.push({ tool: "play_act", what: "pending", then: () => t.mock.timers.tick(20_000) });
  assert.equal(step(await player.act("go north")).did, "go north");
  const moves = world.calls.filter(({ name }) => name === "play_act");
  assert.equal(moves.length, 2);
  assert.equal(typeof moves[0]!.arguments.key, "string");
  assert.deepEqual(moves[1]!.arguments, { token: moves[0]!.arguments.token, retry: "eyJ.retry" });
});

test("two expired replies leave the result unknown until a look", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const player = chat();
  await player.start();
  for (let i = 0; i < 2; i++) {
    world.next.push({ tool: "play_act", what: "before", then: () => t.mock.timers.tick(45_001) });
  }
  const lost = await player.act("wait", "go north");
  assert.equal(step(lost).error, "result-lost");
  assert.deepEqual(lost.notDone, ["go north"]);
  assert.equal((await player.act("wait")).error, "look-first");
  const moves = world.calls.filter(({ name }) => name === "play_act");
  assert.equal(moves.length, 2);
  assert.deepEqual(moves[1], moves[0]);
  await player.look();
  assert.equal(step(await player.act("wait")).did, "wait");
});

test("a pending answer and a dropped socket share one repeat in either order", async () => {
  for (const order of [["pending-talk", "lose-answer"], ["lose-answer", "pending-talk"]] as const) {
    const player = chat();
    await player.start();
    world.calls.length = 0;
    for (const what of order) world.next.push({ tool: "play_act", what });
    assert.equal(step(await player.act("wait")).error, "result-lost");
    const attempts = world.calls.filter(({ name }) => name === "play_act");
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[1], attempts[0]);
  }
});

test("a pending answer is followed up and two lost replies stop the turn", async () => {
  const ann = world.person("Ann");
  const player = chat();
  await player.start();
  world.calls.length = 0;
  world.next.push({ tool: "play_act", what: "pending" });
  assert.equal(step(await player.act("say to Ann: Hello.")).did, "say to Ann: Hello.");
  const said = world.calls.filter(({ name }) => name === "play_act");
  assert.equal(said.length, 2);
  assert.equal(typeof said[0]!.arguments.key, "string");
  assert.deepEqual(said[1]!.arguments, { token: said[0]!.arguments.token, retry: "eyJ.retry" });

  world.calls.length = 0;
  world.next.push({ tool: "play_act", what: "lose-answer" }, { tool: "play_act", what: "lose-answer" });
  ann.says("Hm?");
  const lost = await player.act("say: Anyone?", "go north");
  assert.equal(world.calls.filter(({ name }) => name === "play_act").length, 2);
  assert.deepEqual([step(lost).error, lost.notDone, lost.since], ["result-lost", ["go north"], [{ who: "Ann", words: "Hm?" }]]);
  assert.equal((await player.act("say: Anyone?")).error, "look-first");
  await player.look();
  assert.equal(step(await player.act("say: Well.")).did, "say: Well.");
});

test("no token or id reaches the model, and with the owner's store the guest is sealed there and goes on", async () => {
  const ann = world.person("Ann");
  const entries = new Map<string, string>();
  const store: Store = { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) };
  const seat = () => table(() => ({ url: world.url, live: true, store, secret: "a secret of the owner's own" }), savedState());
  const seen = [await seat().start(from(cy, 0))];
  const { token, id } = world.guests[0]!;
  ann.says(`Is it ${id}?`);
  seen.push(await seat().act([{ do: "go north" }, { do: "talk to Marta: Hello" }], from(cy, 1)), await seat().call("look", {}, from(cy, 2)));
  for (const secret of [token, id, ann.id, "town.", "event-", "persona-"]) assert.ok(!JSON.stringify(seen).includes(secret), secret);
  assert.equal(world.guests.length, 1, "a later process plays the same guest");
  assert.ok(![...entries].flat().join().includes(token));
});

test("each person in a conversation is a guest of their own, and a live world leaves private games as they were", async () => {
  const saved = savedState();
  const privately = await fakeWorld();
  try {
    let live = false;
    const players = table(() => (live ? { url: world.url, live } : { url: privately.url }), saved);
    await players.start(from(cy, 0));
    live = true;
    assert.equal((await players.act([{ do: "wait" }], from(cy, 1))).error, "not-in-yet", "a private game is no seat in the live world");
    await players.start(from(cy, 1));
    await players.start(from(slack("DEE"), 2));
    assert.equal(world.guests.length, 2);
    live = false;
    privately.calls.length = 0;
    assert.equal((await players.act([{ do: "take rock" }], from(cy, 3))).error, undefined);
    assert.equal(privately.calls[0]?.arguments.token, privately.games[0]!.token, "the private game goes on");
    assert.deepEqual((await players.news(from(cy, 4))).since, [], "even quiet messages check the private world");
    assert.ok(privately.calls.every(({ name }) => !name.startsWith("shared_")));
  } finally {
    privately.close();
  }
});

test("a live world has no invitations: a friend writes for themselves, and an invitation to a private game opens nothing", async () => {
  const config = { url: world.url, live: true, door: "invited" as const };
  const players = table(() => config, savedState());
  await players.start(from(cy, 0), "Cy");
  world.calls.length = 0;
  const invited = await players.invite(from(cy, 1), "Cy", { door: true });
  assert.deepEqual([invited.error, invited.forward], ["no-invitation-needed", undefined]);
  assert.match(String(invited.owner), /have the owner add their friend/);
  assert.equal((await players.invite(from(cy, 2))).owner, undefined, "a channel that asks no door has nobody to list");
  assert.equal((await players.join(from(slack("DEE"), 3), "KTRW-7MQX", "Dee")).error, "no-private-games");
  assert.deepEqual(world.calls, [], "the world is asked for neither");
  assert.equal((await players.start(from(slack("DEE"), 4))).place, "Market square");
});

test("the extension takes live as the owner's choice, and private games stay the default", () => {
  const mount = extension as unknown as (config: object) => unknown;
  assert.doesNotThrow(() => mount({ url: "https://world.example/mcp", live: true }));
  assert.throws(() => mount({ url: "https://world.example/mcp", live: "yes" }), /live/);
});

test("speech during a remembered wait interrupts the next move", async () => {
  const ann = world.person("Ann");
  const player = chat();
  await player.start();
  ann.says("Before");
  world.next.push({ tool: "play_act", what: "before", then: () => ann.says("Stop!") });
  const reply = await player.act("wait", "go north");
  assert.deepEqual(reply.since, [{ who: "Ann", words: "Before" }]);
  assert.deepEqual(reply.steps, [{ did: "wait", meanwhile: [{ who: "Ann", words: "Stop!" }] }]);
  assert.deepEqual(reply.notDone, ["go north"]);
  assert.equal((reply.now as Json).place, "Market square");
});
