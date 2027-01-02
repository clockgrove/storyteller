/** Players' photos and voice memos in a texting thread: the tools' answers, what the phone shows, and what the world gets. */

import { once } from "node:events";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import { DEFAULT_CARD } from "../extension/lib/card.ts";
import { passOn } from "../extension/lib/deliver-files.ts";
import { deliver, FILES_ATTRIBUTE, noticeIn, sealFiles, takesFiles, ticketIn, type Clip, type Picture, type Upload } from "../extension/lib/media.ts";
import { table, type TableConfig } from "../extension/lib/table.ts";
import { toModelOutput } from "../extension/lib/ticket.ts";
import type { Json } from "../extension/lib/world.ts";
import { fakeCave, type FakeCave } from "./fake-cave.ts";
import { PLACE } from "./world-media.ts";
import { BANK_CARD, CHECKED_BY, fakeFiles, SEEN_BY, UNREACHABLE, type FakeFiles } from "./fake-files.ts";
import { from, savedState, texter } from "./fake-world.ts";

const SECRET = "a secret of the owner's own";
const card = { ...DEFAULT_CARD, media: { pictures: true, sound: true }, files: true };
const PASSED = "About your photo: it passed the check. Tell me when you're where you want to leave it.";

let cave: FakeCave;
let files: FakeFiles;
before(async () => void (cave = await fakeCave()));
after(() => cave.close());
beforeEach(() => void (files = cave.files = fakeFiles()));

type Sent = { words?: string; picture?: Picture; voice?: Clip };
type Call = (ctx: ReturnType<typeof from>) => Promise<Json>;

/** The messaging service, which holds each file under its reference until it is deleted. */
function service() {
  const held = new Map<string, string>();
  const log: string[] = [];
  let made = 0;
  return {
    held, log,
    /** A file someone texts. */
    file(kind: Upload["kind"], bytes: string, size?: number): Upload {
      const ref = `linq-attachment-${++made}`;
      held.set(ref, bytes);
      return { ref, kind, ...(size ? { size } : {}) };
    },
    hands: {
      async open(ref: string) {
        log.push(`open ${ref}`);
        if (!held.has(ref)) throw new Error("gone");
        return new TextEncoder().encode(held.get(ref));
      },
      async forget(ref: string) {
        log.push(`delete ${ref} with ${files.received.length} at the world`);
        held.delete(ref);
      },
    },
  };
}

/** One player's phone, and the storyteller they text. Its replies are just "Words." */
function phone({ number = "+15551234567", config = {} as Partial<TableConfig>, voice = true } = {}) {
  const linq = service();
  const saved = savedState();
  const players = table(() => ({ url: cave.url, secret: SECRET, cards: { phone: card }, ...config }), saved);
  const chat = `chat-${Math.random()}`;
  const sent: Sent[] = [];
  /** All that a model was given. */
  const read: string[] = [];
  const hands = {
    post: async (words: string, picture?: Picture) => void sent.push({ words, ...(picture ? { picture } : {}) }),
    ...(voice ? { voice: async (clip: Clip) => void sent.push({ voice: clip }) } : {}),
    files: linq.hands,
  };
  let turn = 0;
  /** Sends one message, with these files, that takes these tool calls. Gives what came with the reply and what came after it. */
  const says = async (uploads: Upload[], calls: Call[], steeredBy?: ReturnType<typeof texter>[]) => {
    sent.length = 0;
    const attributes: Record<string, string> = uploads.length > 0 ? { [FILES_ATTRIBUTE]: sealFiles(uploads, SECRET) } : {};
    const ctx = { ...from({ ...texter(number), attributes }, ++turn, chat, steeredBy), conversation: { channel: { kind: "channel:phone" } } };
    let told: Json = {};
    for (const call of calls) {
      told = await call(ctx);
      read.push(JSON.stringify(toModelOutput(told)));
      const notice = noticeIn(told);
      if (notice) sent.push({ words: notice });
    }
    const late: Promise<unknown>[] = [];
    await deliver({ text: "Words.", ticket: ticketIn(told), secret: SECRET }, hands, (work) => void late.push(work));
    await Promise.all(late);
    const reply = sent.findIndex((message) => message.words === "Words.") + 1;
    return { told, first: sent.slice(0, reply), then: sent.slice(reply) };
  };
  const act = (...wishes: string[]): Call => (ctx) => players.act(wishes.map((wish) => ({ do: wish })), ctx);
  const photos = (wish: Parameters<typeof players.photos>[1]): Call => (ctx) => players.photos(ctx, wish);
  const chatting: Call = (ctx) => players.news(ctx);
  return { listen: ((ctx) => players.media(ctx, { play: true })) as Call, linq, says, act, photos, chatting, read, saved, start: ((ctx) => players.start(ctx)) as Call, look: ((ctx) => players.call("look", {}, ctx)) as Call,
    invite: ((ctx) => players.invite(ctx, "Ada")) as Call, join: (code: string): Call => (ctx) => players.join(ctx, code, "Bo"), pictures: (pictures: "on" | "off"): Call => (ctx) => players.media(ctx, { pictures }) };
}

/** A player who has started and said yes, with nothing sent yet. */
async function agreed(options: Parameters<typeof phone>[0] = {}) {
  const ada = phone(options);
  await ada.says([], [ada.start]);
  await ada.says([ada.linq.file("photo", "a first photo")], [ada.chatting]);
  await ada.says([], [ada.photos({ agree: true })]);
  assert.equal(files.received.length, 1);
  files.received = [];
  ada.linq.log.length = 0;
  return ada;
}

const words = (sent: Sent[]) => sent.map((message) => message.words);
const heard = ({ voice }: Sent) => voice && Buffer.from(voice.bytes).toString();

test("before the first file the player is told who will see it, and only their yes sends it to be checked", async () => {
  const ada = phone();
  await ada.says([], [ada.start]);
  const cat = ada.linq.file("photo", "a cat");
  const ask = await ada.says([cat], [ada.chatting]);
  const [notice, reply] = words(ask.first);
  assert.ok(notice!.includes(SEEN_BY) && notice!.includes(`${CHECKED_BY.service} ${CHECKED_BY.does}`) && notice!.includes("Erase anything"), notice);
  assert.equal(reply, "Words.");
  assert.match(String(ask.told.files), /gone nowhere yet/);
  assert.deepEqual([ask.then, files.received, ada.linq.log], [[], [], []], "nothing is fetched or sent before the yes");

  const yes = await ada.says([], [ada.photos({ agree: true })]);
  assert.match(String(yes.told.files), /being passed on and checked now/);
  assert.deepEqual([words(yes.first), words(yes.then)], [["Words."], [PASSED]]);
  assert.deepEqual(files.received, [{ kind: "photo", bytes: "a cat" }]);
  assert.deepEqual(ada.linq.log, [`open ${cat.ref}`, `delete ${cat.ref} with 1 at the world`], "the copy goes once the world has it");

  const next = await ada.says([ada.linq.file("sound", "hello")], [ada.chatting]);
  assert.equal(noticeIn(next.told), null, "one yes is enough");
  assert.match(words(next.then)[0]!, /^About your recording: it passed the check/);
  assert.equal(ada.linq.held.size, 0);
});

test("a refused file gets the world's plain reason, and one the world never had keeps its copy", async () => {
  const ada = await agreed();
  files.verdicts = [{ state: "refused", reason: BANK_CARD }];
  assert.deepEqual(words((await ada.says([ada.linq.file("photo", "a bank card")], [ada.chatting])).then), [`About your photo: ${BANK_CARD}`]);
  assert.equal(ada.linq.held.size, 0);
  assert.match(JSON.stringify((await ada.says([], [ada.look])).told.theirFiles), /not kept.*bank card/);

  files.verdicts = [{ state: "unchecked", outcome: "unreachable", reason: UNREACHABLE }];
  assert.deepEqual(words((await ada.says([ada.linq.file("photo", "a dog")], [ada.chatting])).then), [`About your photo: ${UNREACHABLE}`]);
  assert.equal(ada.linq.held.size, 1);

  const before = files.asked.filter((route) => route === "media/send").length;
  const large = await ada.says([ada.linq.file("sound", "a long talk", 11 * 1024 * 1024)], [ada.chatting]);
  assert.match(words(large.then)[0]!, /too large to send. The most is 10 MB/);
  assert.match(words((await ada.says([{ ref: "unknown", kind: "photo" }], [ada.chatting])).then)[0]!, /couldn't get it from the messaging service/);
  assert.equal(files.asked.filter((route) => route === "media/send").length, before);
});

test("an answer that is lost is looked up and never sent twice, and a slow check is asked about until it is done", async () => {
  const ada = await agreed();
  files.verdicts = [{ lost: true }];
  assert.deepEqual(words((await ada.says([ada.linq.file("photo", "a boat")], [ada.chatting])).then), [PASSED]);
  assert.deepEqual([files.received.length, ada.linq.held.size], [1, 0]);

  const { gameId, token } = Object.values(ada.saved.kept.seats)[0]!.thread.game!;
  const said: string[] = [];
  files.verdicts = [{ state: "checking", then: { state: "refused", reason: BANK_CARD } }];
  await passOn({ mcp: cave.url, gameId: gameId!, token }, [ada.linq.file("photo", "a slow one")], ada.linq.hands, async (text) => said.push(text), 5);
  assert.deepEqual(said, [`About your photo: ${BANK_CARD}`]);
  assert.equal(files.asked.at(-1), "media/collect");
});

test("a yes counts only from the player's own next message, and to the notice as it stands", async () => {
  const ada = phone();
  await ada.says([], [ada.start]);
  const same = await ada.says([ada.linq.file("photo", "a cat")], [ada.chatting, ada.photos({ agree: true })]);
  assert.match(String(same.told.files), /gone nowhere yet/, "not in the message the file came with");
  const steered = await ada.says([], [ada.photos({ agree: true })], [texter("+15559876543")]);
  assert.ok(noticeIn(steered.told), "not when someone else wrote too, so they are asked again");
  await ada.says([], [ada.chatting]);
  assert.ok(noticeIn((await ada.says([], [ada.photos({ agree: true })])).told), "not a message late");
  files.version = "b".repeat(64);
  assert.ok(noticeIn((await ada.says([], [ada.photos({ agree: true })])).told), "not to a notice that has changed");
  assert.deepEqual(files.received, []);
  await ada.says([], [ada.photos({ agree: true })]);
  assert.equal(files.received.length, 1);

  const bo = phone({ number: "+15559876543" });
  await bo.says([], [bo.start]);
  await bo.says([bo.linq.file("photo", "a face")], [bo.chatting]);
  assert.match(String((await bo.says([], [bo.photos({ agree: false })])).told.files), /left out/);
  assert.match(String((await bo.says([], [bo.photos({ agree: true })])).told.files), /No photo or recording of theirs waits/);
  assert.deepEqual([files.received.length, bo.linq.log], [1, []]);
});

test("a carried photo keeps its look name while pictures and place sounds arrive", async (t) => {
  cave.inventoryOnly = true;
  cave.media = { refused: {} };
  t.after(() => {
    delete cave.inventoryOnly;
    cave.media = null;
  });
  const ada = await agreed({});
  await ada.says([], [ada.look]);
  const taken = await ada.says([], [ada.act("take out your photo")]);
  assert.equal(taken.first[0]?.picture?.type, "image/png");
  const sound = await ada.says([], [ada.listen]);
  assert.deepEqual(sound.then.map(heard), [PLACE]);
  const carrying = ((await ada.says([], [ada.look])).told.now as Json).carrying;
  assert.deepEqual(carrying, ["your photo"]);
});

test("a photo is left where they say, and a friend who looks at it gets the picture with its words", async () => {
  const ada = await agreed();
  const { forward } = (await ada.says([], [ada.invite])).told;
  const bo = phone({ number: "+15559876543" });
  await bo.says([], [bo.join(String(forward))]);

  const left = await ada.says([], [ada.act("leave your photo here")]);
  assert.deepEqual((left.told.steps as Json[]).map(({ did }) => did), ["leave your photo here", "drop photograph"], JSON.stringify(left.told));
  const found = await bo.says([], [bo.act("view or play photograph")]);
  assert.deepEqual(found.first.map(({ words: said, picture }) => [said, picture?.type, Buffer.from(picture!.bytes).toString(), picture!.alt]),
    [["Words.", "image/jpeg", "a first photo", "A picture of a first photo."]]);
  assert.match(JSON.stringify(found.told.steps), /A picture of a first photo\./, "and the storyteller has the words");
  assert.deepEqual(found.then, []);

  await bo.says([], [bo.pictures("off")]);
  assert.deepEqual((await bo.says([], [bo.act("look at photograph")])).first, [{ words: "Words." }], "with pictures off, only the words");

  // Whoever finds it can't delete it, and whoever brought it can.
  assert.match(String((await bo.says([], [bo.photos({ remove: "photograph" })])).told.files), /couldn't be deleted/);
  assert.match(String((await ada.says([], [ada.photos({ remove: "photograph" })])).told.files), /deleted for good/);
  assert.doesNotMatch(JSON.stringify((await bo.says([], [bo.look])).told), /photograph/);
});

test("a redirect cannot take a found file to another address", async t => {
  let hits = 0;
  const other = createServer((_req, res) => { hits++; res.end(); });
  other.listen(0, "127.0.0.1");
  await once(other, "listening");
  t.after(() => { delete cave.redirect; other.close(); });
  const address = other.address();
  assert.ok(address && typeof address !== "string");
  const ada = await agreed({});
  await ada.says([], [ada.act("leave your photo here")]);
  cave.redirect = `http://127.0.0.1:${address.port}/file`;
  const found = await ada.says([], [ada.act("view or play photograph")]);
  assert.match(JSON.stringify(found.told.steps), /A picture of a first photo/);
  assert.deepEqual(found.first, [{ words: "Words." }]);
  assert.equal(hits, 0);
});

test("a recording someone finds comes as a voice message where the app has one, and in words elsewhere", async () => {
  for (const voice of [true, false]) {
    files = cave.files = fakeFiles();
    const ada = await agreed({ voice });
    await ada.says([ada.linq.file("sound", "hello there")], [ada.chatting]);
    await ada.says([], [ada.look]);
    await ada.says([], [ada.act("take out your recording")]);
    const played = await ada.says([], [ada.act("play tape")]);
    assert.match(JSON.stringify(played.told.steps), /A voice says hello there\./);
    assert.deepEqual([played.first, played.then.map(heard)], [[{ words: "Words." }], voice ? ["hello there"] : []]);
    if (voice) assert.deepEqual([played.then[0]!.voice!.type, played.then[0]!.voice!.name.split(".").at(-1)], ["audio/mp4", "m4a"]);
  }
});

test("words and a file in one message are one turn: one reply for both, whatever tools it takes", async () => {
  const ada = await agreed();
  const both = await ada.says([ada.linq.file("photo", "a map")], [ada.act("go mouth"), ada.look]);
  assert.match(JSON.stringify(both.told), /mouth/);
  assert.deepEqual([both.first.length, words(both.first), words(both.then)], [1, ["Words."], [PASSED]]);
  assert.deepEqual(files.received.map(({ bytes }) => bytes), ["a map"], "two tool calls pass it on once");

  // The message that begins the game can carry one too.
  const bo = phone({ number: "+15559876543" });
  const first = await bo.says([bo.linq.file("photo", "a face")], [bo.start]);
  assert.ok(first.told.place && noticeIn(first.told));
});

test("the storyteller's model is given no file, reference, pass or token", async () => {
  const ada = await agreed();
  await ada.says([ada.linq.file("photo", "the bytes")], [ada.act("go mouth")]);
  await ada.says([], [ada.look]);
  await ada.says([], [ada.act("leave your photo 2 here")]);
  const shown = await ada.says([], [ada.act("view photograph")]);
  assert.ok(shown.first[0]!.picture);
  const { token, gameId } = Object.values(ada.saved.kept.seats)[0]!.thread.game!;
  const read = ada.read.join("\n");
  assert.ok(read.includes("photograph"));
  for (const secret of ["linq-attachment", "pass.", token, gameId!, "fileNotice", '"media"', "brought."]) assert.ok(!read.includes(secret), secret);
});

test("a world that takes no photos or recordings sends the player's away, and nobody fetches them", async () => {
  assert.equal(await takesFiles(cave.url), true);
  files.kinds = [];
  const ada = phone();
  await ada.says([], [ada.start]);
  const away = await ada.says([ada.linq.file("photo", "a cat")], [ada.act("go mouth")]);
  assert.match(String(away.told.files), /takes no photos or recordings/);
  assert.ok(away.told.steps, "their words are still played");
  assert.deepEqual([away.first, away.then, ada.linq.log], [[{ words: "Words." }], [], []]);
  files.route = () => ({ status: 503, body: { error: "media_uploads_off" } });
  const off = await ada.says([ada.linq.file("photo", "a bird")], [ada.look]);
  assert.match(String(off.told.files), /takes no photos or recordings/);
  cave.files = null;
  assert.equal(await takesFiles(cave.url), false);
  const older = await ada.says([ada.linq.file("photo", "a dog")], [ada.look]);
  assert.match(String(older.told.files), /takes no photos or recordings/, "an older world has no such route");
});

test("a world that can't be asked whether it takes files is not one that takes none", async () => {
  const gone = await fakeCave();
  await gone.close();
  assert.equal(await takesFiles(gone.url), undefined);
});

test("a photo sent to a game the world no longer has isn't told that the world takes none", async () => {
  const ada = await agreed();
  cave.games.pop();
  const { told, then } = await ada.says([ada.linq.file("photo", "a cat")], [ada.look]);
  assert.equal(told.error, "guest-gone");
  assert.match(String(told.files), /game is over.*send it again once they have started a new one/);
  assert.deepEqual([then, files.received, ada.linq.log], [[], [], []]);
});

test("a pending bring finishes the drop before any unrelated wishes", async () => {
  const ada = await agreed();
  cave.pendingReplies = 2;
  const first = await ada.says([], [ada.act("leave your photo here")]);
  assert.equal((first.told.steps as Json[])[0]!.pending, "leave your photo here");
  const next = await ada.says([], [ada.act("go north")]);
  assert.deepEqual((next.told.steps as Json[]).map(step => step.did), ["leave your photo here", "drop photograph"]);
  assert.deepEqual(next.told.notDone, ["go north"]);
  assert.equal(files.lying(cave.games.at(-1)!.visitors[0]!).length, 1);
});

test("picture settings work while a turn is pending and when it settles", async () => {
  const ada = await agreed();
  cave.pendingReplies = 3;
  await ada.says([], [ada.act("leave your photo here")]);
  const waiting = await ada.says([], [ada.pictures("off")]);
  assert.equal(waiting.told.pictures, "off");
  assert.equal(((waiting.told.earlier as Json).steps as Json[])[0]!.pending, "leave your photo here");
  const settled = await ada.says([], [ada.pictures("on")]);
  assert.equal(settled.told.pictures, "on");
  assert.equal(((settled.told.earlier as Json).steps as Json[])[1]!.did, "drop photograph");
});
