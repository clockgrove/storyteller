import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { door } from "../extension/lib/door.ts";
import type { Sender } from "../extension/lib/player.ts";
import { table, type Store, type TableConfig } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import inviteTool from "../extension/tools/invite.ts";
import { fakeCave, type FakeCave } from "./fake-cave.ts";
import { from, savedState, texter } from "./fake-world.ts";

const SECRET = "a secret of the owner's own";
const NUMBER = "+1 555 010 0199";
const [ADA, BO, CY] = ["+15551234567", "+447700900123", "+15557654321"] as const;

let cave: FakeCave;
beforeEach(async () => void (cave = await fakeCave()));
afterEach(() => cave.close());

const mapStore = () => {
  const entries = new Map<string, string>();
  const store: Store = { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) };
  return { entries, store };
};

/** What the model is given of an answer, as the invite tool gives it: all but the message the channel posts itself. */
const forModel = async (answer: Json): Promise<Json> => ((await inviteTool.toModelOutput!(answer as never)) as unknown as { value: Json }).value;

let threads = 0;
/** One person texting the storyteller, in a thread and with saved state of their own. A script picks the tools. */
function thread(phone: string, config: Partial<TableConfig> = {}) {
  const sender: Sender = texter(phone);
  const players = table(() => ({ url: cave.url, ...config }), savedState());
  const chat = `chat-${++threads}`;
  let turn = 0;
  /** All that this thread's model has read: the person's messages and what its tools answered. */
  const read: string[] = [];
  /** What the storyteller posts here besides its replies. */
  const posted: string[] = [];
  /** The tokens this thread's calls to the world carried. */
  const tokens = new Set<unknown>();
  return {
    sender, read, posted, tokens,
    async says(words: string, use: (players: ReturnType<typeof table>, ctx: ReturnType<typeof from>) => Promise<Json>): Promise<Json> {
      read.push(words);
      const before = cave.calls.length;
      const answer = await use(players, from(sender, turn++, chat));
      for (const { arguments: args } of cave.calls.slice(before)) if (args.token !== undefined) tokens.add(args.token);
      if (typeof answer.forward === "string") posted.push(answer.forward);
      const told = await forModel(answer);
      read.push(JSON.stringify(told));
      return told;
    },
  };
}
const does = (...wishes: string[]) => (players: ReturnType<typeof table>, ctx: ReturnType<typeof from>) => players.act(wishes.map((wish) => ({ do: wish })), ctx);
/** All that follows "Invitation:", as the join tool asks for it. */
const lineIn = (message: string) => message.match(/Invitation: (.+)/)![1]!;
const codeIn = (message: string) => message.match(/Invitation: (\S+)/)![1]!;

test("two players in two threads part, one stops a sound, both ask what happened, and they win", async () => {
  const { store, entries } = mapStore();
  const config = { store, secret: SECRET, door: "invited" as const };
  const owner = { who: "invited" as const, listed: [ADA], store, secret: SECRET };
  const [ada, bo] = [thread(ADA, config), thread(BO, config)];

  await ada.says("hi, I'm Ada, can i play", (players, ctx) => players.start(ctx, "Ada"));
  assert.equal(await door(owner, { sender: bo.sender, name: BO, text: "hi can i play" }), "out", "Bo is not in yet");
  const invited = await ada.says("can my mate bo come along?", (players, ctx) => players.invite(ctx, undefined, { to: NUMBER, door: true }));
  assert.equal(invited.friendSees, "Ada");
  assert.equal(ada.posted.length, 1, "the invitation is one message of its own");
  assert.deepEqual([bo.posted, bo.read], [[], []], "and nothing went to Bo");
  const message = ada.posted[0]!;
  assert.match(message, new RegExp(`^Come and play a small world with me\\..*AI.*\\n\\nTo join, send this whole message to \\${NUMBER},.*\\n\\nInvitation: [A-Z2-9]{4}-[A-Z2-9]{4}\\n\\nIt lets one person in, within 24 hours\\.$`, "s"));

  // Ada forwards it, and Bo sends it on to the storyteller.
  const text = `${message}\n\nBo`;
  assert.equal(await door(owner, { sender: bo.sender, name: BO, text }), "in");
  const joined = await bo.says(text, (players, ctx) => players.join(ctx, codeIn(text), "Bo"));
  assert.equal(joined.error, undefined);
  const told = joined.tellThemFirst as Json;
  assert.match(String(told.ai), /AI runs this world/);
  assert.deepEqual(told.alsoInThisGame, ["Ada"]);
  assert.match(String(told.othersSee), /A guest name chosen by the world, and, when in the same place, what they do and say there/);
  assert.equal(cave.games.length, 1, "one game");
  assert.equal(cave.games[0]!.visitors.length, 2, "with both in it");
  assert.equal(await door(owner, { sender: bo.sender, name: BO, text: "ok what now" }), "in", "Bo stays let in");

  // They part. Ada goes down to the stairs, and Bo stays in the hut.
  const down = await ada.says("go down to the stairs", does("go mouth", "go stairs"));
  assert.deepEqual(down.since, [{ what: "Bo arrived." }]);
  assert.equal(Object.keys(down)[0], "since", "it comes first");
  const stuck = await ada.says("take the stone", does("take stone"));
  assert.deepEqual(stuck.since, [], "Ada has been told of Bo's arrival");
  assert.match(JSON.stringify(stuck.steps), /will not come loose/);

  // Bo stops the hum.
  const lit = await bo.says("light the lantern", does("light lantern"));
  assert.deepEqual(lit.since, [{ what: "Ada left." }]);
  assert.match(JSON.stringify(lit.steps), /The hum stops\./);

  // Both ask what happened. Ada heard it stop. Bo did it.
  const adaAsks = await ada.says("what happened?", (players, ctx) => players.call("recap", {}, ctx));
  assert.deepEqual(adaAsks.since, [{ what: "The hum stops." }]);
  assert.deepEqual(adaAsks.latest, ["Bo arrived.", "go mouth", "go stairs", "The hum stops."].map(text => ({ text })));
  const boAsks = await bo.says("what happened?", (players, ctx) => players.call("recap", {}, ctx));
  assert.deepEqual(boAsks.since, [], "Bo's own doing is no news to Bo");
  assert.deepEqual(boAsks.latest, ["Ada left.", "light lantern", "The hum stops."].map(text => ({ text })));

  // Ada takes the stone, which wins it for both. Bo hears of it whatever Bo writes next.
  const won = await ada.says("take the stone now", does("take stone"));
  assert.match(JSON.stringify(won.steps), /You won the game/);
  const boHears = await bo.says("lol nice", (players, ctx) => players.news(ctx));
  assert.deepEqual(boHears.since, [{ what: "Ada won the game." }]);
  assert.equal(cave.games[0]!.outcome, "won");

  // Nothing one perceived is anywhere in what the other's model read.
  const [adaRead, boRead] = [ada.read.join("\n"), bo.read.join("\n")];
  assert.match(adaRead, /stairs[^]*Wet steps[^]*stone/);
  assert.doesNotMatch(boRead, /stairs|Wet steps|Wind at|will not come loose|Smooth and pale|"take stone"/);
  assert.match(boRead, /light lantern/);
  assert.doesNotMatch(adaRead.slice(adaRead.indexOf("go down")), /lantern|Bo lit|"light/);
  // Each one's calls carry only their own token, and neither model sees a secret.
  const [first, second] = cave.games[0]!.visitors;
  assert.deepEqual([[...ada.tokens], [...bo.tokens]], [[first!.token], [second!.token]]);
  for (const secret of [first!.token, second!.token, first!.guestId, second!.guestId, cave.games[0]!.gameId]) {
    assert.ok(!adaRead.includes(secret) && !boRead.includes(secret) && !message.includes(secret));
    assert.ok(![...entries].some(([key, value]) => key.includes(secret) || (secret.startsWith("eyJ") && value.includes(secret))));
  }
  assert.ok(!adaRead.includes(codeIn(message)), "Ada's model never sees the code");
  for (const phone of [ADA, BO]) assert.ok(![...entries].flat().join().includes(phone.slice(1)), "and the store holds no number");
});

test("an invitation lets one person in, and never the one who made it", async () => {
  const { store } = mapStore();
  const config = { store, secret: SECRET };
  const [ada, bo, cy] = [thread(ADA, config), thread(BO, config), thread(CY, config)];
  await ada.says("play", (players, ctx) => players.start(ctx));
  await ada.says("bring bo", (players, ctx) => players.invite(ctx));
  const code = codeIn(ada.posted[0]!);
  assert.equal((await ada.says(code, (players, ctx) => players.join(ctx, code))).error, "own-invitation");
  // However it is typed.
  assert.equal((await bo.says(code, (players, ctx) => players.join(ctx, ` ${code.toLowerCase().replace("-", "–")}.`))).error, undefined);
  assert.equal((await cy.says(code, (players, ctx) => players.join(ctx, code))).error, "invitation-refused");
  assert.equal((await cy.says("BCDF-GHJK", (players, ctx) => players.join(ctx, "BCDF-GHJK"))).error, "invitation-refused", "nor does a made-up one");
  assert.equal(cave.games[0]!.visitors.length, 2);
  const full = await ada.says("bring cy too", (players, ctx) => players.invite(ctx));
  assert.deepEqual([full.error, /The game is full\./.test(String(full.reason))], ["no-invitation", true]);
});

test("a player who started without a name goes by the one they invite with, and two can't share a name", async () => {
  const { store } = mapStore();
  const config = { store, secret: SECRET };
  const [ada, bo] = [thread(ADA, config), thread(BO, config)];
  await ada.says("play", (players, ctx) => players.start(ctx));
  assert.equal((await ada.says("it's Ada, bring bo", (players, ctx) => players.invite(ctx, "Ada"))).friendSees, "Ada");
  const code = codeIn(ada.posted[0]!);
  assert.equal((await bo.says("ada", (players, ctx) => players.join(ctx, code, "ada"))).error, "name-taken");
  const joined = await bo.says("ok Bo", (players, ctx) => players.join(ctx, code, "Bo"));
  assert.deepEqual([(joined.tellThemFirst as Json).alsoInThisGame, joined.people], [["Ada"], ["Ada"]]);
  await ada.says("say hi", does("say: hi Bo", "go mouth"));
  const next = await bo.says("look", (players, ctx) => players.call("look", {}, ctx));
  assert.deepEqual(next.since, [{ who: "Ada", words: "hi Bo", outOfSight: true }, { what: "Ada left." }]);
  assert.doesNotMatch(bo.read.join(), /Visitor 1/);
});

test("joining over a game still going asks first, and the invitation still works after the yes", async () => {
  const { store } = mapStore();
  const config = { store, secret: SECRET };
  const [ada, bo] = [thread(ADA, config), thread(BO, config)];
  await ada.says("play", (players, ctx) => players.start(ctx));
  await bo.says("play", (players, ctx) => players.start(ctx));
  await ada.says("bring bo", (players, ctx) => players.invite(ctx));
  const code = codeIn(ada.posted[0]!);
  assert.equal((await bo.says(code, (players, ctx) => players.join(ctx, code))).error, "confirm-first");
  assert.equal((await bo.says("yes", (players, ctx) => players.join(ctx, code))).error, undefined);
  assert.equal(cave.games[0]!.visitors.length, 2);
});

test("without a store, the message carries the world's own invitation, and two threads still share a game", async () => {
  const [ada, bo] = [thread(ADA), thread(BO)];
  await ada.says("play", (players, ctx) => players.start(ctx, "Ada"));
  await ada.says("bring bo", (players, ctx) => players.invite(ctx));
  assert.match(ada.posted[0]!, /send this whole message to the storyteller I play with/);
  assert.match(ada.posted[0]!, /Anyone with a copy can join, even after you do\. Please keep it private\./);
  const joined = await bo.says(ada.posted[0]!, (players, ctx) => players.join(ctx, codeIn(ada.posted[0]!)));
  assert.deepEqual([joined.error, joined.people], [undefined, ["Ada"]]);
  assert.match(String((joined.tellThemFirst as Json).othersSee), /^A guest name chosen by the world/);
  assert.equal(cave.games.length, 1);
});

test("an invitation and a replacement question include the newly observed scene", async () => {
  const ada = thread(ADA);
  await ada.says("play", (players, ctx) => players.start(ctx));
  const visitor = cave.games[0]!.visitors[0]!;
  visitor.place = "mouth";
  const invitation = await ada.says("bring bo", (players, ctx) => players.invite(ctx));
  assert.equal((invitation.now as Json).description, "Wind at the cave mouth.");
  visitor.place = "stairs";
  const question = await ada.says("start over", (players, ctx) => players.start(ctx));
  assert.equal(question.error, "confirm-first");
  assert.equal((question.now as Json).description, "Wet steps going down.");
  const fresh = await ada.says("yes", (players, ctx) => players.start(ctx));
  assert.equal(fresh.place, "hut");
  assert.equal(fresh.now, undefined);
});

test("news waits while the world can't be reached, and an action whose answer was lost is told from the feed", async () => {
  const { store } = mapStore();
  const config = { store, secret: SECRET };
  const [ada, bo] = [thread(ADA, config), thread(BO, config)];
  await ada.says("play", (players, ctx) => players.start(ctx, "Ada"));
  await ada.says("bring bo", (players, ctx) => players.invite(ctx));
  await bo.says("join", (players, ctx) => players.join(ctx, codeIn(ada.posted[0]!), "Bo"));
  cave.lose = "play_look";
  assert.equal((await ada.says("hm", (players, ctx) => players.news(ctx))).error, "world-unreachable");
  assert.deepEqual((await ada.says("hm", (players, ctx) => players.news(ctx))).since, [{ what: "Bo arrived." }]);
  assert.deepEqual((await ada.says("hm", (players, ctx) => players.news(ctx))).since, [], "told once");
  cave.lose = "play_act";
  assert.match(JSON.stringify((await bo.says("light it", does("light lantern"))).steps), /The hum stops/);
  const attempts = cave.calls.filter(c => c.name === "play_act");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(cave.games[0]!.visitors[1]!.turn, 1);
  assert.deepEqual((await bo.says("and?", (players, ctx) => players.call("look", {}, ctx))).since, []);
  // The one beside them saw who did it.
  assert.deepEqual((await ada.says("what was that", (players, ctx) => players.news(ctx))).since, [{ what: "Bo lit the lantern." }, { what: "The hum stops." }]);
});

test("a world for one says so, a player with no game is told, and the owner's list is mentioned", async () => {
  cave.close();
  cave = await fakeCave(1);
  const ada = thread(ADA);
  assert.equal((await ada.says("bring bo", (players, ctx) => players.invite(ctx))).error, "no-game");
  await ada.says("play", (players, ctx) => players.start(ctx));
  assert.match(String((await ada.says("bring bo", (players, ctx) => players.invite(ctx))).reason), /for one visitor/);
  assert.deepEqual(ada.posted, []);
  const calls = cave.calls.length;
  await ada.says("hm", (players, ctx) => players.news(ctx));
  assert.equal(cave.calls.length, calls + 1, "a private world can change even with one guest");
  cave.close();
  cave = await fakeCave();
  const listed = thread(BO, { door: "listed" });
  await listed.says("play", (players, ctx) => players.start(ctx));
  assert.match(String((await listed.says("bring cy", (players, ctx) => players.invite(ctx, undefined, { door: true }))).owner), /have the owner add/);
});

test("where the owner's door isn't asked, as in the browser, an invitation doesn't mention the owner's list", async () => {
  for (const door of ["listed", "invited"] as const) {
    const ada = thread(ADA, { door });
    await ada.says("play", (players, ctx) => players.start(ctx));
    const invited = await ada.says("bring bo", (players, ctx) => players.invite(ctx, undefined, {}));
    assert.deepEqual([ada.posted.length, invited.owner], [1, undefined]);
  }
});

test("a third player is told of the friend who joined before, whom nobody there can see", async () => {
  cave.close();
  cave = await fakeCave(3);
  for (const config of [{ store: mapStore().store, secret: SECRET }, {}]) {
    const [ada, bo, cy] = [thread(ADA, config), thread(BO, config), thread(CY, config)];
    await ada.says("play", (players, ctx) => players.start(ctx, "Ada"));
    await ada.says("bring bo", (players, ctx) => players.invite(ctx));
    await bo.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[0]!), "Bo"));
    // Both leave the hut, so Cy sees neither on arriving.
    await ada.says("go", does("go mouth"));
    await bo.says("go", does("go mouth"));
    await ada.says("bring cy", (players, ctx) => players.invite(ctx));
    const joined = await cy.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[1]!), "Cy"));
    assert.equal(joined.people, "nobody else in sight");
    assert.deepEqual((joined.tellThemFirst as Json).alsoInThisGame, ["Ada", "Bo"], config.store ? "with a store" : "without one");
  }
});

test("without a store, a friend who joined out of the inviter's sight is told of as one who may be there", async () => {
  cave.close();
  cave = await fakeCave(4);
  const [ada, bo, cy, dee] = [thread(ADA), thread(BO), thread(CY), thread("+15550001111")];
  await ada.says("play", (players, ctx) => players.start(ctx));
  // Ada gives a name only now, and is away when Bo comes.
  await ada.says("it's Ada, bring bo", (players, ctx) => players.invite(ctx, "Ada", {}, "Bo"));
  assert.match(ada.posted[0]!, /\nInvitation: \S{43} \(in the game: Ada\)\n/);
  await ada.says("go", does("go mouth", "go stairs"));
  await bo.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[0]!), "Bo"));
  await bo.says("go", does("go mouth"));
  await ada.says("bring my sister", (players, ctx) => players.invite(ctx, undefined, {}, "+1 555 000 1111"));
  assert.match(ada.posted[1]!, /\(in the game: Ada; also invited: Bo\)\n/);
  const joined = await cy.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[1]!), "Cy"));
  const told = joined.tellThemFirst as Json;
  assert.deepEqual([told.alsoInThisGame, told.mayAlsoBeInThisGame], [["Ada"], ["Bo"]]);
  assert.match(String(told.note), /invited after that may be in the game too/);
  // Ada meets Bo, who is then sure, and never Cy, whose number goes no further.
  await ada.says("go", does("go mouth"));
  await ada.says("bring dee", (players, ctx) => players.invite(ctx, undefined, {}, "Dee"));
  assert.match(ada.posted[2]!, /\(in the game: Ada, Bo; also invited: someone else\)\n/);
  assert.equal((await dee.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[2]!), "bo"))).error, "name-taken");
  // The code alone still lets them in.
  const bare = await dee.says("join", (players, ctx) => players.join(ctx, codeIn(ada.posted[2]!), "Dee"));
  assert.match(String((bare.tellThemFirst as Json).alsoInThisGame), /^Whoever sent them the invitation/);
});

test("without a store, an inviter who never gave a name is listed as the world names them", async () => {
  cave.close();
  cave = await fakeCave(3);
  const [ada, bo, cy] = [thread(ADA), thread(BO), thread(CY)];
  await ada.says("play", (players, ctx) => players.start(ctx));
  await ada.says("bring bo", (players, ctx) => players.invite(ctx));
  await bo.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[0]!), "Bo"));
  await ada.says("bring cy", (players, ctx) => players.invite(ctx));
  const joined = await cy.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[1]!), "Cy"));
  assert.deepEqual([(joined.tellThemFirst as Json).alsoInThisGame, joined.people], [["Visitor 1", "Bo"], ["Ada", "Bo"]]);
});

test("a phone number given as a name reaches no friend", async () => {
  cave.close();
  cave = await fakeCave(3);
  for (const config of [{ store: mapStore().store, secret: SECRET }, {}]) {
    const [ada, bo, cy] = [thread(ADA, config), thread(BO, config), thread(CY, config)];
    await ada.says("play", (players, ctx) => players.start(ctx, "+1 555 123 4567"));
    const invited = await ada.says("bring bo", (players, ctx) => players.invite(ctx));
    const first = await bo.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[0]!), "+44 7700 900123"));
    await ada.says("bring cy", (players, ctx) => players.invite(ctx));
    const second = await cy.says("join", (players, ctx) => players.join(ctx, lineIn(ada.posted[1]!), "Cy"));
    assert.deepEqual((first.tellThemFirst as Json).alsoInThisGame, ["Visitor 1"]);
    assert.doesNotMatch(JSON.stringify([ada.posted, invited, first.tellThemFirst, second.tellThemFirst]), /555 123|7700 900/);
  }
});
