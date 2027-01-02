import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { DEFAULT_CARD } from "../extension/lib/card.ts";
import { deliver, FILES_ATTRIBUTE, noticeIn, sealFiles, takesFiles, ticketIn, type Upload } from "../extension/lib/media.ts";
import { table } from "../extension/lib/table.ts";
import { toModelOutput } from "../extension/lib/ticket.ts";
import type { Json } from "../extension/lib/world.ts";
import { savedState, texter, from } from "./fake-world.ts";
import { world } from "./local-world.ts";
import { mediaWorld } from "./media-world.ts";
import { PAINTING } from "./world-media.ts";

test("local guests get only their turn and control files and sound in private worlds and towns", async t => {
  const backend = await mediaWorld(t);
  const { url } = backend;
  assert.equal(await takesFiles(url), true, "the messaging service can discover guest uploads");
  const secret = "a secret of the owner's own";
  const cards = { phone: { ...DEFAULT_CARD, media: { pictures: true, sound: true }, files: true } };
  for (const live of [false, true]) {
    const player = table(() => ({ url, live, secret, cards }), savedState());
    let n = 0;
    const ctx = (upload?: Upload) => ({
      ...from({ ...texter("+15551234567"), attributes: upload ? { [FILES_ATTRIBUTE]: sealFiles([upload], secret) } : {} }, ++n),
      conversation: { channel: { kind: "channel:phone" } },
    });
    const posted: string[] = [];
    const reply = async (answer: Json) => {
      assert.doesNotMatch(JSON.stringify(toModelOutput(answer)), /private-ref|private-bytes|https?:|storyteller_files/);
      const work: Promise<unknown>[] = [];
      posted.length = 0;
      await deliver({ text: "Words", secret, ticket: ticketIn(answer) }, {
        post: async (words, picture) => posted.push(picture ? picture.type === "image/png" ? "PNG" : Buffer.from(picture.bytes).toString() : words),
        voice: async clip => posted.push(clip.name),
        files: { open: async () => Buffer.from("private-bytes"), forget: async () => {} },
      }, promise => work.push(promise));
      await Promise.all(work);
    };
    const start = await player.start(ctx());
    assert.equal(start.place, "Lighthouse hall");
    await reply(start);
    assert.deepEqual(posted, ["Words", PAINTING], backend.calls.join());
    const opened = backend.calls.filter(path => path.endsWith("/media/open")).length;
    const film = await player.act([{ do: "view or play Larder" }], ctx());
    assert.match(JSON.stringify(film.steps), /The ship rounds the cape/);
    await reply(film);
    assert.deepEqual(posted, ["Words"]);
    assert.equal(backend.calls.filter(path => path.endsWith("/media/open")).length, opened);
    await reply(await player.media(ctx(), { pictures: "off", sound: "on", play: true }));
    assert.ok(posted.includes("place.mp3"));
    const before = backend.turns.length;
    const movedNorth = await player.act([{ do: "go north" }], ctx());
    assert.equal((movedNorth.now as Json).place, "Chart gallery");
    await reply(movedNorth);
    assert.deepEqual(posted, ["Words", "turn.mp3"]);
    assert.equal(backend.turns.length, before, "no second read of the place");
    assert.doesNotMatch(JSON.stringify(backend.turns), /token|invitation|howTo|undoId|private-ref/);
    await player.media(ctx(), { sound: "off" });
    const other = table(() => ({ url, live, secret, cards }), savedState());
    const friend = () => ({ ...from(texter("+15559876543"), ++n, "friend"), conversation: { channel: { kind: "channel:phone" } } });
    if (live) await other.start(friend());
    else {
      const invitation = await player.invite(ctx());
      await other.join(friend(), String(invitation.forward).match(/Invitation: (\S+)/)![1]!);
    }
    const moved = await other.act([{ do: "go north" }], friend());
    assert.equal((moved.now as Json).place, "Chart gallery");
    let picture = "";
    const fallback: string[] = [];
    await deliver({ text: "Gallery", secret, ticket: ticketIn(moved) }, {
      post: async (words, image) => {
        if (image) {
          picture = image.type;
          throw new Error("App declined picture");
        }
        fallback.push(words);
      },
    }, () => {});
    assert.equal(picture, "image/png");
    assert.deepEqual(fallback, ["Gallery"]);
    const notice = await player.news(ctx({ kind: "photo", ref: "private-ref" }));
    assert.match(noticeIn(notice) ?? "", /who will see it[^]*checked first/);
    await reply(await player.photos(ctx(), { agree: true }));
    assert.match(posted.join(), /passed the check/);
    const leave = async (kind: "photo" | "recording") => {
      const action = `leave your ${kind} here`;
      const left = await player.act([{ do: action }], ctx());
      assert.deepEqual((left.steps as Json[]).map(step => step.did), [action, `drop your ${kind}`],
        `${live ? "Town" : "Private game"}: ${JSON.stringify(left.steps)}`);
    };
    await leave("photo");
    const found = await other.act([{ do: "view or play photograph" }], friend());
    assert.match(JSON.stringify(found.steps), /Red sails/);
    await reply(found);
    assert.deepEqual(posted, ["private-bytes"]);
    assert.match(String((await player.photos(ctx(), { remove: "photograph" })).files), /deleted for good/);

    await reply(await player.news(ctx({ kind: "sound", ref: "private-ref-2" })));
    assert.match(posted.join(), /passed the check/);
    await leave("recording");
    const played = await other.act([{ do: "play tape" }], friend());
    assert.match(JSON.stringify(played.steps), /Red sails/);
    await reply(played);
    assert.deepEqual(posted, ["Words", "recording.m4a"]);
    assert.match(String((await player.photos(ctx(), { remove: "tape" })).files), /deleted for good/);
  }

  backend.budget.spent = true;
  const town = table(() => ({ url, live: true, secret, cards }), savedState());
  const ctx = (n: number) => ({ ...from(texter("+15550000001"), n), conversation: { channel: { kind: "channel:phone" } } });
  await town.start(ctx(1));
  const refused = await town.media(ctx(2), { pictures: "on", sound: "on" });
  assert.match(JSON.stringify(refused.cannot), /budget/);
});

test("a town without guest media explains its policy and delivers only words", async t => {
  const { url } = await world(t, async () => new Response(), false);
  const secret = "a secret of the owner's own";
  const cards = { phone: { ...DEFAULT_CARD, media: { pictures: true, sound: true } } };
  const town = table(() => ({ url, live: true, secret, cards }), savedState());
  const ctx = (n: number) => ({ ...from(texter("+15550000001"), n), conversation: { channel: { kind: "channel:phone" } } });
  const start = await town.start(ctx(1));
  assert.equal(start.place, "Lighthouse hall");
  const answer = await town.media(ctx(2), { pictures: "on", sound: "on", play: true });
  const reason = "This world doesn't offer this kind of media, so it comes to you in words.";
  assert.deepEqual(answer.cannot, [reason]);
  const posted: string[] = [];
  const work: Promise<unknown>[] = [];
  await deliver({ text: reason, secret, ticket: ticketIn(answer) }, {
    post: async (words, picture) => posted.push(picture ? "picture" : words),
    voice: async clip => posted.push(clip.name),
  }, promise => work.push(promise));
  await Promise.all(work);
  assert.deepEqual(posted, [reason]);
});

async function clipTurn(t: TestContext) {
  const backend = await mediaWorld(t);
  const { url } = backend;
  const secret = "a secret of the owner's own";
  const cards = { phone: { ...DEFAULT_CARD, media: { pictures: false, sound: true } } };
  const player = table(() => ({ url, live: true, secret, cards }), savedState());
  const ctx = (n: number) => ({ ...from(texter("+15550000002"), n), conversation: { channel: { kind: "channel:phone" } } });
  const send = async (answer: Json) => {
    const posted: string[] = [];
    const work: Promise<unknown>[] = [];
    await deliver({ text: "Words", secret, ticket: ticketIn(answer) }, {
      post: async words => posted.push(words),
      voice: async clip => posted.push(clip.name),
    }, promise => work.push(promise));
    await Promise.all(work);
    return { playing: answer.playing, posted };
  };

  const fetchWorld = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetchWorld(input, init);
    if (typeof init?.body === "string" && JSON.parse(init.body).params?.name === "play_act") {
      await response.arrayBuffer();
      throw new TypeError("lost response");
    }
    return response;
  });
  assert.equal((await player.start(ctx(1))).place, "Lighthouse hall");
  return { player, ctx, send };
}

test("a requested clip is promised only when sent, including after a lost answer or leaving", async t => {
  const { player, ctx, send } = await clipTurn(t);
  const listen = async (n: number) => send(await player.media(ctx(n), { play: true }));
  assert.deepEqual(await listen(2), {
    playing: "A clip of the place comes as a message of its own after your reply.",
    posted: ["Words", "place.mp3"],
  });
  const act = await player.act([{ do: "go north" }], ctx(3));
  assert.equal((act.steps as Json[])[0]!.error, "result-lost");
  const lost = await listen(3);
  assert.equal(((await player.call("leave", {}, ctx(4))).outcome as Json).status, "committed");
  const left = await listen(4);
  const words = { playing: undefined, posted: ["Words"] };
  assert.deepEqual({ lost, left }, { lost: words, left: words });
});

test("a requested clip is cancelled when a later call loses an answer or leaves in the same message", async t => {
  const { player, ctx, send } = await clipTurn(t);
  const listen = async (n: number) => {
    const answer = await player.media(ctx(n), { play: true });
    assert.equal(answer.playing, "A clip of the place comes as a message of its own after your reply.");
    assert.ok(ticketIn(answer));
  };
  await listen(2);
  const act = await player.act([{ do: "go north" }], ctx(2));
  assert.equal((act.steps as Json[])[0]!.error, "result-lost");
  const lost = await send(act);

  await listen(3);
  const leave = await player.call("leave", {}, ctx(3));
  assert.equal((leave.outcome as Json).status, "committed");
  const left = await send(leave);

  const words = { playing: undefined, posted: ["Words"] };
  assert.deepEqual({ lost, left, afterAct: act.cannot, afterLeave: leave.cannot }, {
    lost: words, left: words,
    afterAct: ["The world's answer was lost, so the requested clip won't come."],
    afterLeave: ["You left the place, so the requested clip won't come."],
  });
  // Texting channels keep the last ticket they receive, so replace the earlier one.
  assert.ok(ticketIn(act));
  assert.ok(ticketIn(leave));
});
