/** A player's thread on a channel that shows pictures and sound: the tools' answers, and all the channel sends for them. */

import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";

import { DEFAULT_CARD } from "../extension/lib/card.ts";
import { deliver, deliveryFor, ticketIn, type Clip, type Picture } from "../extension/lib/media.ts";
import { due, newShowing, opened, saw, visibleTurn } from "../extension/lib/showing.ts";
import { table, type TableConfig } from "../extension/lib/table.ts";
import { toModelOutput } from "../extension/lib/ticket.ts";
import type { Json } from "../extension/lib/world.ts";
import { fakeCave, type FakeCave } from "./fake-cave.ts";
import { PAINTING, PLACE, TURN } from "./world-media.ts";
import { liveWorld } from "./fake-live-world.ts";
import { from, savedState, texter } from "./fake-world.ts";

const SECRET = "a secret of the owner's own";
const cards = { phone: { ...DEFAULT_CARD, media: { pictures: true, sound: true } } };
const sender = texter("+15551234567");

let cave: FakeCave;
before(async () => { cave = await fakeCave(); });
after(() => cave.close());
beforeEach(() => {
  cave.mediaRequests = [];
  cave.media = { refused: {} };
  cave.settingsStatus = undefined;
  Object.assign(cave, { turns: [], failures: {}, painting: Promise.resolve(), unpainted: false, noDrawing: false });
});

type Sent = { words?: string; picture?: Picture; voice?: Clip; reaction?: true };

/** One player's phone, and the storyteller they text. Its replies are just "Words." */
function phone(config: Partial<TableConfig> = {}, chat = `chat-${Math.random()}`) {
  const saved = savedState();
  const players = table(() => ({ url: cave.url, secret: SECRET, cards, ...config }), saved);
  const sent: Sent[] = [];
  const hands = {
    post: async (words: string, picture?: Picture) => void sent.push({ words, ...(picture ? { picture } : {}) }),
    voice: async (voice: Clip) => void sent.push({ voice }),
    react: async () => void sent.push({ reaction: true }),
  };
  let turn = 0;
  let late: Promise<unknown>[] = [];
  type Call = (ctx: ReturnType<typeof from>) => Promise<Json>;
  const text = async (...calls: Call[]) => {
    const ctx = { ...from(sender, ++turn, chat), conversation: { channel: { kind: "channel:phone" } } };
    let told: Json = {};
    for (const call of calls) told = await call(ctx);
    await deliver({ text: "Words.", ticket: ticketIn(told), secret: SECRET }, hands, (work) => void late.push(work));
    return told;
  };
  /** Sends one message that takes these tool calls, and gives what the phone showed at once and what came later. */
  const says = async (...calls: Call[]) => {
    sent.length = 0;
    const told = await text(...calls);
    const first = sent.splice(0);
    await Promise.all(late.splice(0));
    return { told, first, then: sent.splice(0) };
  };
  const act = (...wishes: string[]): Call => (ctx) => players.act(wishes.map((wish) => ({ do: wish })), ctx);
  return { says, text, sent, late, hands, saved, act, start: (ctx: Parameters<Call>[0]) => players.start(ctx), look: (ctx: Parameters<Call>[0]) => players.call("look", {}, ctx),
    chat: (ctx: Parameters<Call>[0]) => players.news(ctx), media: (wish: Parameters<typeof players.media>[1]): Call => (ctx) => players.media(ctx, wish) };
}

const heard = ({ voice }: Sent) => voice && Buffer.from(voice.bytes).toString();
const LATER = 31 * 60_000;
/** Moves the clock on, for a player who comes back. */
const wait = (ms: number) => {
  const now = Date.now() + ms;
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now });
};

test("a private game sends a picture and a clip from the world address", async () => {
  const ada = phone();
  await ada.says(ada.start);
  const move = await ada.says(ada.act("go mouth"));
  assert.equal(move.first[0]!.picture?.type, "image/png");
  const sound = await ada.says(ada.media({ play: true }));
  assert.deepEqual(sound.then.map(heard), [PLACE]);
  assert.deepEqual(cave.mediaRequests, [cave.games.at(-1)!.gameId]);
});

test("a world with drawings alone illustrates a look without asking for a painting or sound", async () => {
  cave.media = { forms: ["pictures"], refused: {} };
  const ada = phone();
  const start = await ada.says(ada.start);
  assert.equal(start.first[0]?.picture?.alt, "A drawing of the hut.");
  assert.deepEqual(start.then, []);
  assert.equal((await ada.says(ada.media({ play: true }))).told.playing, undefined);
  assert.deepEqual(cave.turns.map(turn => turn.form), ["pictures"]);
});

test("a new private game cannot use the previous game's availability", async () => {
  const ada = phone();
  await ada.says(ada.start);
  const firstGame = cave.games.at(-1)!.gameId;
  assert.ok((await ada.says(ada.act("go mouth"))).first[0]!.picture);

  await ada.says(ada.start);
  cave.media = null;
  cave.turns = [];
  const again = await ada.says(ada.start);
  assert.ok(again.told.place);
  const secondGame = cave.games.at(-1)!.gameId;
  assert.notEqual(secondGame, firstGame);
  const move = await ada.says(ada.act("go mouth"));
  assert.deepEqual([move.first, move.then], [[{ words: "Words." }], []]);
  assert.deepEqual(cave.turns, []);
  assert.deepEqual(cave.mediaRequests, [firstGame, secondGame]);
});

test("a world without media leaves the words alone", async () => {
  for (const settings of [null, { forms: [], refused: {} }]) {
    cave.mediaRequests = [];
    cave.media = settings;
    const ada = phone();
    await ada.says(ada.start);
    const move = await ada.says(ada.act("go mouth"));
    assert.deepEqual([move.first, move.then], [[{ words: "Words." }], []]);
    assert.deepEqual(cave.turns, []);
    assert.equal(cave.mediaRequests.length, 1);
  }
});

for (const imageFirst of [false, true]) {
  test(imageFirst ? "image-first painting keeps the description and disclosure in text messages"
      : "text painting sends only the picture and disclosure after the story", async t => {
    const ada = phone();
    cave.media!.forms = ["painting"];
    const alt = "Made by AI. A painting of the hut.";
    const facts = { carried: ["wet rope"], lightLeft: { name: "lamp", left: 2, capacity: 4 },
      conditions: ["Dark"], changes: ["you took rope"], compared: true };
    cave.paintingContent = [
      { type: "text", text: alt, _meta: { alt: "You carry: wet rope. lamp: 2 of 4 left. Dark. Since your last look: you took rope.", facts } },
      { type: "image", mimeType: "image/jpeg", data: Buffer.from(PAINTING).toString("base64") },
    ];
    if (imageFirst) cave.paintingContent.reverse();
    t.after(() => { delete cave.paintingContent; });
    const { first, then } = await ada.says(ada.start);
    assert.deepEqual(first, [{ words: "Words." }]);
    assert.deepEqual(then, [{ words: "Made by AI.", picture: {
      alt, type: "image/jpeg", bytes: Buffer.from(PAINTING), name: "painting.jpg",
    } }]);
  });
}

test("a move's picture comes with the words, and a look's or a return's painting comes after them", async (t) => {
  t.after(() => mock.timers.reset());
  const ada = phone();
  await ada.says(ada.start);

  const move = await ada.says(ada.act("go mouth"));
  assert.equal(move.first.length, 1, "one message");
  assert.equal(move.first[0]!.words, "Words.");
  assert.equal(move.first[0]!.picture!.type, "image/png");
  assert.deepEqual(move.then, []);

  const painted = (message: Sent) => [message.words, message.picture?.type, Buffer.from(message.picture!.bytes).toString()];
  const look = await ada.says(ada.look);
  assert.deepEqual(look.first, [{ words: "Words." }]);
  assert.deepEqual(look.then.map(painted), [["Made by AI.", "image/jpeg", PAINTING]]);

  assert.deepEqual((await ada.says(ada.act("look around"))).then.map(painted), look.then.map(painted));
  assert.deepEqual((await ada.says(ada.act("go hut", "examine lantern"))).first.map(({ picture }) => picture?.alt), ["A drawing of the hut."]);
  const closer = await ada.says(ada.act("examine lantern"));
  assert.deepEqual([closer.first, closer.then], [[{ words: "Words." }], []], "a closer look at one thing is words");
  await ada.says(ada.act("go mouth"));

  // Two moves and a needless look are one message, so one picture.
  const walk = await ada.says(ada.act("go stairs", "go mouth"), ada.act("go hut"), ada.look);
  assert.equal(walk.first.length + walk.then.length, 1);
  assert.equal(walk.first[0]!.picture!.alt, "A drawing of the hut.");

  wait(LATER);
  cave.turns = [];
  const back = await ada.says(ada.chat);
  assert.deepEqual(back.first, [{ words: "Words." }]);
  assert.deepEqual(back.then.filter(({ picture }) => picture).map(painted), [["Made by AI.", "image/jpeg", PAINTING]]);
  assert.ok(cave.turns.some(({ form }) => form === "painting"));
});

test("the place's clip comes as a voice message on a return or when asked, and each message's once sound is on", async (t) => {
  t.after(() => mock.timers.reset());
  const ada = phone();
  const start = await ada.says(ada.start);
  const move = await ada.says(ada.act("go mouth"));
  assert.deepEqual([...start.then, ...move.first, ...move.then].filter(({ voice }) => voice), [], "none before it is due");

  const ask = await ada.says(ada.media({ play: true }));
  assert.deepEqual(ask.first, [{ words: "Words." }]);
  assert.deepEqual(ask.then.map(heard), [PLACE], "the clip and no painting");
  assert.equal(ask.then[0]!.voice!.transcript, "Wind in the mouth.");

  wait(LATER);
  assert.deepEqual((await ada.says(ada.act("go hut"))).then.map(heard).filter(Boolean), [PLACE]);

  const on = await ada.says(ada.media({ sound: "on" }));
  assert.match(String(on.told.ai), /AI makes the voices/);
  cave.turns = [];
  const turn = await ada.says(ada.act("go mouth", "go stairs"));
  assert.deepEqual(turn.then.map(heard), [TURN, TURN]);
  assert.deepEqual(turn.then.map(message => message.voice!.transcript), [
    "Clip transcript: Made by AI. Ann: Mind the step in the mouth.",
    "Clip transcript: Made by AI. Ann: Mind the step in the stairs.",
  ]);
  await ada.says(ada.media({ sound: "off" }));
  assert.deepEqual((await ada.says(ada.act("go mouth"))).then, []);
  wait(LATER);
  assert.deepEqual((await ada.says(ada.chat)).then.map(heard), [undefined], "a painting and no clip");
});

test("a stalled upload releases the next move at the sound deadline", async t => {
  const ada = phone();
  await ada.says(ada.start);
  await ada.says(ada.media({ sound: "on" }));
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const started = Promise.withResolvers<void>();
  const voice = ada.hands.voice;
  ada.hands.voice = async () => {
    started.resolve();
    return new Promise<never>(() => {});
  };
  await ada.text(ada.act("go mouth"));
  await started.promise;
  let finished = false;
  ada.late[0]!.then(() => { finished = true; });
  ada.hands.voice = voice;
  // The next render takes longer than the gap between the two messages.
  cave.onRadio = () => t.mock.timers.tick(5_000);
  t.after(() => { delete cave.onRadio; });
  t.mock.timers.tick(1_000);
  await ada.text(ada.act("go stairs"));
  assert.equal(finished, false);
  t.mock.timers.tick(179_000);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(finished, true);
  await Promise.all(ada.late);
  assert.deepEqual(ada.sent.flatMap(item => item.voice ? [item.voice.transcript] : []), [
    "Clip transcript: Made by AI. Ann: Mind the step in the stairs.",
  ]);
});

test("a move that changes nothing to see gets a reaction and no picture", async () => {
  const ada = phone();
  await ada.says(ada.start);
  cave.turns = [];
  for (const wish of ["go mouth", "light lantern"]) assert.deepEqual((await ada.says(ada.act(wish))).first.map(({ reaction }) => reaction), [undefined], wish);
  await ada.says(ada.act("go stairs"));
  cave.turns = [];
  // The stone will not come loose while the hum goes on.
  const { first, then } = await ada.says(ada.act("take stone"));
  assert.deepEqual([first, then], [[{ reaction: true }, { words: "Words." }], []]);
  assert.deepEqual(cave.turns, []);
});

test("every picture has its alt text, and with pictures off the words carry everything", async () => {
  const ada = phone();
  const pictures = [...(await ada.says(ada.start)).then, ...(await ada.says(ada.act("go mouth"))).first];
  assert.deepEqual(pictures.map(({ picture }) => picture?.alt), ["Made by AI. A painting of the hut.", "A drawing of the mouth."]);

  await ada.says(ada.media({ pictures: "off" }));
  cave.turns = [];
  const move = await ada.says(ada.act("go hut"));
  const look = await ada.says(ada.look);
  assert.deepEqual([move.first, move.then, look.first, look.then], [[{ words: "Words." }], [], [{ words: "Words." }], []]);
  assert.match(JSON.stringify([move.told.now, look.told]), /cold hearth[^]*lantern/, "the model still has all there is to tell");
  assert.deepEqual(cave.turns, []);
});

test("a player's pictures and sound go off and on, and stay so in a new game", async () => {
  const ada = phone();
  await ada.says(ada.start);
  const off = await ada.says(ada.media({ pictures: "off", sound: "off" }));
  assert.deepEqual([off.told.pictures, off.told.sound], ["off", "off, except when they ask to hear the place"]);
  await ada.says(ada.start);
  const again = await ada.says(ada.start);
  assert.ok(again.told.place, "a new game began");
  assert.deepEqual(again.then, []);
  assert.deepEqual((await ada.says(ada.act("go mouth"))).first, [{ words: "Words." }]);

  const on = await ada.says(ada.media({ pictures: "on" }));
  assert.deepEqual([on.told.pictures, on.told.cannot], ["on", undefined]);
  assert.ok((await ada.says(ada.act("go hut"))).first[0]!.picture);
});

test("the player hears in the world's words why a kind of media can't come", async () => {
  cave.media!.forms = ["pictures", "painting"];
  cave.media!.refused = { voice: "budget_spent", ambient_sound: "world_disallows" };
  const ada = phone();
  await ada.says(ada.start);
  const { told, then } = await ada.says(ada.media({ sound: "on", play: true }));
  assert.match(JSON.stringify(told.cannot), /used up its media budget[^]*doesn't offer this kind/);
  assert.equal(told.playing, undefined);
  assert.deepEqual(then, []);

  cave.media = { refused: {} };
  cave.media.refused.voice = "budget_spent";
  cave.failures.radio = 402;
  const bo = phone();
  await bo.says(bo.start);
  await bo.says(bo.media({ sound: "on" }));
  assert.match((await bo.says(bo.act("go mouth"))).then[0]!.words!, /used up its media budget/);
  assert.deepEqual((await bo.says(bo.act("go hut"))).then, [], "and is told once");
});

test("a radio refusal during cached availability explains the world policy once", async () => {
  const ada = phone();
  await ada.says(ada.start);
  await ada.says(ada.media({ sound: "on" }));
  cave.media!.refused.voice = "world_disallows";
  cave.failures.radio = 403;
  assert.match((await ada.says(ada.act("go mouth"))).then[0]!.words!, /doesn't offer this kind/);
  assert.deepEqual((await ada.says(ada.act("go hut"))).then, []);
});

test("missing radio without a reason stays quiet and leaves the next refusal audible", async t => {
  t.after(() => mock.timers.reset());
  for (const status of [429, 403, 200]) {
    cave.settingsStatus = status === 200 ? undefined : status;
    cave.media = { forms: [], refused: {} };
    const ada = phone();
    await ada.says(ada.start);
    await ada.says(ada.media({ sound: "on" }));
    const move = await ada.says(ada.act("go mouth"));
    assert.deepEqual([...move.first, ...move.then], [{ words: "Words." }], `availability ${status}`);

    cave.settingsStatus = undefined;
    cave.media.refused.voice = "budget_spent";
    wait(8 * 60_000);
    const refusal = await ada.says(ada.act("go hut"));
    assert.deepEqual([...refusal.first, ...refusal.then], [
      { words: "Words." },
      { words: "This world has used up its media budget for now, so it comes to you in words. Try again later." },
    ]);
  }
});

test("a refresh that drops radio explains the refusal once without asking for a clip", async t => {
  t.after(() => mock.timers.reset());
  const ada = phone();
  await ada.says(ada.start);
  await ada.says(ada.media({ sound: "on" }));
  assert.deepEqual((await ada.says(ada.act("go mouth"))).then.map(heard), [TURN]);
  cave.turns = [];
  cave.media = { forms: ["pictures"], refused: { voice: "budget_spent" } };
  wait(8 * 60_000);
  const refusal = await ada.says(ada.act("go hut"));
  assert.deepEqual([...refusal.first, ...refusal.then].map(message => message.words), [
    "Words.", "This world has used up its media budget for now, so it comes to you in words. Try again later.",
  ]);
  const next = await ada.says(ada.act("go mouth"));
  assert.deepEqual([...next.first, ...next.then].map(message => message.words), ["Words."]);
  assert.ok(!cave.turns.some(turn => turn.form === "radio"));
});

test("the words still come when the world gives nothing", async () => {
  const words = [{ words: "Words." }];
  const ada = phone();
  await ada.says(ada.start);
  cave.failures.pictures = 503;
  assert.deepEqual((await ada.says(ada.act("go mouth"))).first, words);
  cave.failures.sound = 404;
  assert.deepEqual((await ada.says(ada.media({ play: true }))).then, [{ words: "No sound came from the world just now." }]);

  cave.media = null;
  const bo = phone();
  await bo.says(bo.start);
  const { first, then } = await bo.says(bo.act("go mouth"));
  assert.deepEqual([first, then], [words, []]);
  assert.match(JSON.stringify((await bo.says(bo.media({ pictures: "on" }))).told.cannot), /sends no pictures or sound here/);

  // A picture the app refuses is left out, and its words go alone.
  const posted: string[] = [];
  cave.failures = {};
  const ticket = ticketIn((await ada.says(ada.act("go hut"))).told);
  await deliver({ text: "Words.", ticket, secret: SECRET }, { post: async (text, picture) => {
    if (picture) throw new Error("too large");
    posted.push(text);
  } }, () => {});
  assert.deepEqual(posted, ["Words."]);
});

test("a world that could not answer about media is asked again in a minute, and one that said no is not", async (t) => {
  t.after(() => mock.timers.reset());
  for (const status of [429, 409, 401, 400]) {
    cave.settingsStatus = status;
    const ada = phone();
    await ada.says(ada.start);
    const { told } = await ada.says(ada.media({ pictures: "on" }));
    assert.match(JSON.stringify(told.cannot), /couldn't be asked/, `settings ${status}`);
    cave.settingsStatus = undefined;
    wait(61_000);
    assert.ok((await ada.says(ada.act("go mouth"))).first[0]!.picture, `settings ${status}`);
  }

  cave.media = null;
  const bo = phone();
  await bo.says(bo.start);
  cave.media = { refused: {} };
  wait(61_000);
  assert.match(JSON.stringify((await bo.says(bo.media({ pictures: "on" }))).told.cannot), /sends no pictures or sound here/);
});

test("a town without settings stays in words even on a phone with pictures enabled", async (t) => {
  const world = await liveWorld();
  t.after(() => world.close());
  const player = phone({ url: world.url, live: true });
  const { told, first, then } = await player.says(player.start);
  assert.equal(told.place, "Market square");
  assert.deepEqual([first, then], [[{ words: "Words." }], []]);
  assert.match(JSON.stringify((await player.says(player.media({ pictures: "on", sound: "on" }))).told.cannot), /couldn't be asked/);
  assert.deepEqual(cave.turns, []);
});

test("a painting that comes after the player's next message is dropped", async () => {
  const ada = phone();
  await ada.says(ada.start);
  const held = Promise.withResolvers<void>();
  cave.painting = held.promise;
  await ada.text(ada.look);
  await ada.text(ada.chat);
  held.resolve();
  await Promise.all(ada.late);
  assert.deepEqual(ada.sent, [{ words: "Words." }, { words: "Words." }]);

  cave.failures.painting = 409;
  assert.deepEqual((await ada.says(ada.look)).then, [], "nor a drawing in its place when the world says so");
});

function browserPhone(chat: string) {
  const ada = phone({}, chat);
  const browser = (told: Json) => deliveryFor(ticketIn(told)!, SECRET, sender, chat, false)!(ada.hands);
  const ctx = (turn: number) => ({ ...from(sender, turn, chat), conversation: { channel: { kind: "channel:phone" } } });
  return { ada, browser, ctx };
}

test("browser drawing fallback starts before a later action in the same room", async t => {
  const { ada, browser, ctx } = browserPhone("same-room");
  const first = await ada.start(ctx(1));
  const held = Promise.withResolvers<void>();
  cave.painting = held.promise;
  cave.unpainted = true;
  const pending = browser(first);
  try {
    await t.waitFor(() => assert.equal(cave.turns.length, 2));
    assert.deepEqual(cave.turns.map(turn => turn.form).sort(), ["painting", "pictures"]);
    await ada.act("light lantern")(ctx(2));
  } finally {
    held.resolve();
    await pending;
  }
  assert.equal(cave.games.at(-1)!.lit, true);
  assert.equal(cave.turns.length, 2);
  assert.deepEqual(ada.sent.flatMap(item => item.picture?.alt ?? []), ["A drawing of the hut."]);
});

test("browser painting wins even when the drawing was requested while it was pending", async t => {
  const { ada, browser, ctx } = browserPhone("both");
  const held = Promise.withResolvers<void>();
  cave.painting = held.promise;
  const pending = browser(await ada.start(ctx(1)));
  try {
    await t.waitFor(() => assert.ok(cave.turns.some(turn => turn.form === "pictures")));
  } finally {
    held.resolve();
    await pending;
  }
  assert.deepEqual(ada.sent.flatMap(item => item.picture?.alt ?? []), ["Made by AI. A painting of the hut."]);
});

test("browser drawing place and painting place must match the original message", async t => {
  const { ada, browser, ctx } = browserPhone("late-picture");
  const first = await ada.start(ctx(1));
  const held = Promise.withResolvers<void>();
  cave.painting = held.promise;
  cave.unpainted = true;
  const pending = browser(first);
  try {
    await t.waitFor(() => assert.equal(cave.turns.length, 2));
    await browser(await ada.act("go mouth")(ctx(2)));
  } finally {
    held.resolve();
    await pending;
  }
  assert.deepEqual(ada.sent.flatMap(item => item.picture?.alt ?? []), ["A drawing of the mouth.", "A drawing of the hut."]);
  // Even the first request can reach the world after the move.
  ada.sent.length = 0;
  await browser(first);
  assert.deepEqual(cave.turns.map(turn => turn.form).sort(), ["painting", "painting", "pictures", "pictures", "pictures"]);
  cave.unpainted = false;
  await browser(first);
  assert.deepEqual(ada.sent, [{ words: "" }, { words: "" }]);
});

test("browser without images leaves the message alone", async () => {
  cave.unpainted = cave.noDrawing = true;
  const { ada, browser, ctx } = browserPhone("empty");
  await browser(await ada.start(ctx(1)));
  assert.deepEqual(ada.sent, [{ words: "" }]);
});

test("painting alone or by text makes no speculative drawing request", async () => {
  cave.media!.forms = ["painting"];
  cave.unpainted = true;
  const { ada, browser, ctx } = browserPhone("painting-only");
  await browser(await ada.start(ctx(1)));
  assert.deepEqual(ada.sent, [{ words: "" }]);
  cave.media = { refused: {} };
  cave.unpainted = false;
  const text = phone();
  const { then } = await text.says(text.start);
  assert.equal(then[0]?.picture?.type, "image/jpeg");
  assert.deepEqual(cave.turns.map(turn => turn.form), ["painting", "painting"]);
});

test("a painting that fails its check gives way to the world's drawing", async () => {
  cave.unpainted = true;
  const ada = phone();
  const { then } = await ada.says(ada.start);
  assert.equal(then[0]?.picture?.alt, "A drawing of the hut.");
  assert.equal(then[0]?.words, "", "a drawing isn't called AI-made");
  assert.deepEqual(cave.turns.map(({ form }) => form).filter((form) => form !== "sound"), ["painting", "pictures"]);
});

test("the model, the saved game and the ticket show no token or game id", async () => {
  const entries = new Map<string, string>();
  const ada = phone({ store: { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) } });
  await ada.says(ada.start);
  const { told } = await ada.says(ada.act("go mouth"));
  const { token, guestId } = cave.games.at(-1)!.visitors[0]!;
  const ticket = ticketIn(told)!;
  assert.ok(ticket);
  assert.equal(JSON.stringify(toModelOutput(told)).includes(ticket), false);
  assert.doesNotMatch(JSON.stringify([...entries.values()]) + ticket, new RegExp(token));
  assert.doesNotMatch(ticket + JSON.stringify(toModelOutput(told)), new RegExp(`${guestId}|${cave.games.at(-1)!.gameId}`));
});

test("a channel or world without media works as before", async () => {
  const without: Partial<TableConfig>[] = [{ cards: {} }, { cards: { phone: DEFAULT_CARD } }];
  for (const config of without) {
    const ada = phone(config);
    await ada.says(ada.start);
    const { told, first, then } = await ada.says(ada.act("go mouth"));
    assert.deepEqual([ticketIn(told), first, then], [null, [{ words: "Words." }], []]);
    assert.equal((await ada.says(ada.media({ pictures: "on" }))).told.error, "words-only");
  }
});

test("a guest ignores a scope for another world", async () => {
  cave.media = { refused: {}, worldId: "another-world" };
  const ada = phone();
  const { first } = await ada.says(ada.start);
  assert.equal(first[0]!.picture, undefined);
  assert.deepEqual(cave.turns, []);
});

test("guest-made objects appear in the room and move into the picture's inventory", () => {
  const kite = { id: "kite", name: "A kite", description: "Red silk", lit: false };
  const made = [{ ...kite, privateNote: "hidden" }];
  const room = visibleTurn({ made }, {}, null);
  const carried = visibleTurn({ made, inventory: ["kite"] }, {}, null);
  assert.deepEqual((room.look as Json).entities, [kite]);
  assert.deepEqual((carried.look as Json).entities, []);
  assert.deepEqual(carried.inventory, [kite]);
  const before = saw(opened(newShowing(), 1, 1), visibleTurn({}, {}, null), "looked")!;
  const after = saw(opened(before, 2, 2), room, "acted")!;
  assert.deepEqual(due(after).picture, {});
});

test("a clip comes when what they hear starts, stops or is new here, and not while it stays the same", () => {
  let showing = newShowing(), sequence = 0;
  const turn = (room: string, sounds: string[], how: "looked" | "acted" = "acted") => {
    const heard = sounds.map(sound => ({ sound, text: "You hear it.", distanceM: ++sequence, exit: "door" }));
    showing = saw(opened(showing, ++sequence, sequence), visibleTurn({ place: { id: room }, heard }, {}, null), how)!;
    return due(showing).clip;
  };
  assert.equal(turn("quay", [], "looked"), false, "nothing to hear");
  assert.equal(turn("mill", ["A wheel turns."]), true, "new here");
  assert.equal(turn("loft", ["A wheel turns."]), false, "the same sound from another room");
  assert.equal(turn("loft", []), true, "it stops");
  assert.equal(turn("loft", ["A wheel turns."], "looked"), true, "it starts again by itself");
  showing = { ...showing, sound: "off" };
  assert.equal(turn("quay", []), false, "they turned sound off");
});

test("residents count as inhabitants alongside visitors and outside the room objects", () => {
  const resident = { id: "inn.keeper", name: "Marta" };
  const visitor = { id: "guest.ann", name: "Ann" };
  const turn = visibleTurn({
    residents: [resident], people: [{ id: "self", name: "Ada" }, visitor],
    things: [{ ...resident, description: "She keeps the inn." }],
  }, {}, "self");
  assert.deepEqual(turn.people, [{ ...visitor, kind: "visitor" }, { ...resident, kind: "inhabitant" }]);
  assert.deepEqual((turn.look as Json).entities, []);
});

test("residents appear as people in the tool reply on a picture channel", async t => {
  cave.resident = { id: "inn.keeper", name: "Marta", description: "She keeps the inn." };
  t.after(() => { delete cave.resident; });
  const ada = phone();
  const { told, then } = await ada.says(ada.start);
  assert.deepEqual(told.people, ["Marta"]);
  assert.doesNotMatch(JSON.stringify(told.here), /Marta/);
  assert.equal(then[0]?.picture?.type, "image/jpeg");
});

test("a redirect never takes pictures or sound to another address", async t => {
  let hits = 0;
  const other = createServer((_request, response) => {
    hits++;
    response.end();
  });
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  t.after(() => { delete cave.redirect; other.close(); });
  const address = other.address();
  assert.ok(address && typeof address !== "string");
  cave.redirect = `http://127.0.0.1:${address.port}/elsewhere`;
  const ada = phone();
  assert.deepEqual((await ada.says(ada.start)).then, []);
  assert.deepEqual((await ada.says(ada.act("go mouth"))).first, [{ words: "Words." }]);
  await ada.says(ada.media({ play: true }));
  assert.deepEqual(cave.turns.map(turn => turn.form), ["painting", "pictures", "sound"]);
  assert.equal(hits, 0);
});

test("a missing or short secret leaves the phone in words and tells only the owner", async t => {
  const warnings = t.mock.method(console, "warn", () => {});
  for (const secret of [undefined, "short"]) {
    const ada = phone({ secret });
    const start = await ada.says(ada.start);
    assert.deepEqual([start.first, start.then, ticketIn(start.told)], [[{ words: "Words." }], [], null]);
    assert.equal((await ada.says(ada.act("go mouth"))).first[0]?.words, "Words.");
  }
  const browser = phone({ secret: undefined, cards: {} });
  assert.equal((await browser.says(browser.start)).told.place, "hut");
  assert.equal(warnings.mock.callCount(), 2);
  for (const call of warnings.mock.calls) assert.match(String(call.arguments[0]), /STORYTELLER_SECRET.*16 characters/);
  assert.deepEqual(cave.mediaRequests, []);
});

test("terminal collection stops when the table learns the guest is gone", async t => {
  const world = await fakeCave();
  t.after(() => world.close());
  world.media = { forms: ["pictures"], refused: {} };
  const ada = phone({ url: world.url });
  await ada.says(ada.start);
  const original = globalThis.fetch;
  const clip = "turn-" + "dc".repeat(16);
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    if (url.pathname !== "/v1/runtime/visitors/turn") return original(url, init);
    const request = JSON.parse(String(init.body));
    if (request.clip) {
      reads.push(request.clip);
      return Response.json({ version: 1, content: [], clip });
    }
    const response = await original(url, init);
    if (request.turnMedia !== "pictures") return response;
    return Response.json({ ...await response.json(), content: [], clip });
  });
  const errors: string[] = [];
  t.mock.method(console, "error", (line: string) => errors.push(line));
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  await ada.text(ada.act("go mouth"));
  const poll = async () => {
    await new Promise<void>(resolve => setImmediate(resolve));
    t.mock.timers.tick(1500);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  await poll();
  assert.deepEqual(reads, [clip]);
  world.games.at(-1)!.visitors.length = 0;
  assert.equal((await ada.text(ada.chat)).error, "guest-gone");
  await poll();
  assert.deepEqual(reads, [clip]);
  await Promise.all(ada.late);
  assert.deepEqual(errors.filter(line => line.startsWith("The storyteller")), ["The storyteller could not collect pending turn media."]);
  assert.deepEqual(ada.sent.filter(item => item.words), [{ words: "Words." }, { words: "Words." }]);
});
