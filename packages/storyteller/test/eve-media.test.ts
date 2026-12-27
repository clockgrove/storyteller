/** Guest play in a texting thread, with the template as it ships (eve-app.ts) and a stand-in for the world's media desk. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { eveApp } from "./eve-app.ts";
import { fakeCave } from "./fake-cave.ts";
import { fakeDesk, PASS } from "./fake-desk.ts";

const ADA = "+15551234567";

test("private play sends pictures on a phone with a configured desk", { timeout: 120_000 }, async (t) => {
  const cave = await fakeCave();
  cave.media = { pass: PASS, refused: {} };
  const desk = await fakeDesk();
  t.after(() => desk.close());
  const { gets, lines, said } = await eveApp(t, cave, { PLAYERS: ADA, MEDIA_DESK_URL: desk.url });
  const start = await gets(ADA, "hi, I'm Ada", 2);
  assert.equal(start[1]!.picture?.type, "image/jpeg", said());
  const [move] = await gets(ADA, "do go mouth");
  assert.equal(move!.picture?.alt, "A drawing of the mouth.");
  assert.match(move!.text, /Wind at the cave mouth/);
  assert.equal((await gets(ADA, "look again", 2))[1]!.picture?.type, "image/jpeg");
  await gets(ADA, "stop pictures please");
  assert.equal((await gets(ADA, "do go hut"))[0]!.picture, undefined);
  assert.deepEqual(desk.asked.map(({ path }) => path), ["/paintings", "/pictures", "/paintings"]);
  assert.deepEqual(cave.mediaRequests, [cave.games[0]!.gameId]);
  assert.doesNotMatch(JSON.stringify(lines("model.jsonl")), /media.pass.sig|a painting of the mouth/i);
});
