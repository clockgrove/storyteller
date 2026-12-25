/** Pictures and sound in a texting thread, with the template as it ships (eve-app.ts) and a stand-in for the world's media desk. */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { eveApp } from "./eve-app.ts";
import { fakeCave } from "./fake-cave.ts";
import { fakeDesk, PAINTING, PASS, PLACE } from "./fake-desk.ts";

const ADA = "+15551234567";

test("by text, a move's words and picture come together, a look's or return's painting comes after, and pictures stop when asked", { timeout: 120_000 }, async (t) => {
  const cave = await fakeCave();
  cave.media = { pass: PASS, refused: {} };
  const desk = await fakeDesk();
  t.after(() => desk.close());
  const { gets, lines, said, traces } = await eveApp(t, cave, { PLAYERS: ADA, MEDIA_DESK_URL: desk.url });
  const pictures = (messages: Awaited<ReturnType<typeof gets>>) => messages.map(({ picture }) => picture && [picture.type, picture.alt]);
  const painting = (place: string) => ["image/jpeg", `Made by AI. A painting of the ${place}.`];

  assert.deepEqual(pictures(await gets(ADA, "hi, I'm Ada", 2)), [undefined, painting("hut")]);
  const [move, ...more] = await gets(ADA, "do go mouth");
  assert.ok(move!.picture, said());
  assert.deepEqual([move!.picture!.type, move!.picture!.alt, more], ["image/png", "A drawing of the mouth.", []]);
  assert.match(move!.picture!.start, /^.PNG/);
  assert.match(move!.text, /Wind at the cave mouth/);

  const look = await gets(ADA, "look again", 2);
  assert.deepEqual(pictures(look), [undefined, painting("mouth")]);
  assert.equal(look[1]!.picture!.start, PAINTING);

  await gets(ADA, "do go stairs");
  const [reaction, words] = await gets(ADA, "do take stone", 2);
  assert.deepEqual([reaction!.reaction, words!.picture], [true, undefined]);
  assert.match(words!.text, /will not come loose/);
  assert.deepEqual((await gets(ADA, "how does it sound", 2)).map(({ voice }) => voice), [undefined, PLACE.slice(0, 24)]);

  // An hour goes by.
  const file = join(traces, "store.json");
  const store = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  const [key] = Object.keys(store).filter((name) => name.startsWith("storyteller:game:"));
  const seat = JSON.parse(store[key!]!);
  seat.thread.showing.wrote -= 3_600_000;
  writeFileSync(file, JSON.stringify({ ...store, [key!]: JSON.stringify(seat) }));
  const [hello, ...back] = await gets(ADA, "lol", 3);
  assert.equal(hello!.picture, undefined);
  assert.deepEqual([back.some(({ voice }) => voice), back.some(({ picture }) => picture)], [true, true]);

  await gets(ADA, "stop the pictures please");
  assert.deepEqual(pictures(await gets(ADA, "do go mouth")), [undefined]);

  const model = JSON.stringify(lines("model.jsonl"));
  assert.match(model, /never see or hear them/, "the model is told how pictures go out");
  assert.doesNotMatch(model, new RegExp(`${PASS}|"media"|v1\\\\.[\\\\w-]{16}\\\\.`), "and reads no ticket or pass");
});
