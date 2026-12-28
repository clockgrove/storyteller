/** Guest play in a texting thread, with the template as it ships (eve-app.ts). */

import assert from "node:assert/strict";
import { test } from "node:test";

import { eveApp } from "./eve-app.ts";
import { fakeCave } from "./fake-cave.ts";

const ADA = "+15551234567";

test("private play sends pictures on a phone from the world", { timeout: 120_000 }, async (t) => {
  const cave = await fakeCave();
  cave.media = { refused: {} };
  const { gets, lines, said } = await eveApp(t, cave, { PLAYERS: ADA });
  const start = await gets(ADA, "hi, I'm Ada", 2);
  assert.equal(start[1]!.picture?.type, "image/jpeg", said());
  const [move] = await gets(ADA, "do go mouth");
  assert.equal(move!.picture?.alt, "A drawing of the mouth.");
  assert.match(move!.text, /Wind at the cave mouth/);
  assert.equal((await gets(ADA, "look again", 2))[1]!.picture?.type, "image/jpeg");
  await gets(ADA, "stop pictures please");
  assert.equal((await gets(ADA, "do go hut"))[0]!.picture, undefined);
  assert.deepEqual(cave.turns.map(({ form }) => form), ["painting", "pictures", "painting"]);
  assert.deepEqual(cave.mediaRequests, [cave.games[0]!.gameId]);
  assert.doesNotMatch(JSON.stringify(lines("model.jsonl")), /a painting of the mouth/i);
});
