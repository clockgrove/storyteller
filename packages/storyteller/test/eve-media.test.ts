/** Pictures and sound in a texting thread, with the template as it ships (eve-app.ts) and a stand-in for the world's media desk. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { eveApp } from "./eve-app.ts";
import { fakeCave } from "./fake-cave.ts";
import { fakeDesk, PASS } from "./fake-desk.ts";

const ADA = "+15551234567";

test("private play stays in words even on a phone with a configured desk", { timeout: 120_000 }, async (t) => {
  const cave = await fakeCave();
  cave.media = { pass: PASS, refused: {} };
  const desk = await fakeDesk();
  t.after(() => desk.close());
  const { gets, lines, said } = await eveApp(t, cave, { PLAYERS: ADA, MEDIA_DESK_URL: desk.url });
  for (const text of ["hi, I'm Ada", "do go mouth", "look again", "lol"]) {
    const messages = await gets(ADA, text);
    assert.deepEqual(messages.map(({ picture, voice }) => [picture, voice]), [[undefined, undefined]], said());
    if (text === "do go mouth") assert.match(messages[0]!.text, /Wind at the cave mouth/);
  }
  assert.deepEqual([desk.asked, cave.mediaRequests], [[], []]);
  assert.doesNotMatch(JSON.stringify(lines("model.jsonl")), /media.pass.sig|pictures_and_sound/);
});
