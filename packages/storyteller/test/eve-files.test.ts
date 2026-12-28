/** Screening a photo in a texting thread, with the template as it ships (eve-app.ts) and a world that takes files. */

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { eveApp } from "./eve-app.ts";
import { fakeCave } from "./fake-cave.ts";
import { fakeFiles } from "./fake-files.ts";

const ADA = "+15551234567";

test("private play waits for consent and keeps attachments out of the model", { timeout: 120_000 }, async (t) => {
  const cave = await fakeCave();
  const files = (cave.files = fakeFiles());
  const { gets, lines, said, traces } = await eveApp(t, cave, { PLAYERS: ADA });
  /** A photo at the messaging service, which someone texts. */
  const photo = (ref: string, bytes: string) => {
    writeFileSync(join(traces, ref), bytes);
    return [{ ref, type: "image/jpeg", name: `${ref}.jpg`, size: bytes.length }];
  };
  const turns = () => lines<{ messages: { role: string }[] }>("model.jsonl").filter(({ messages }) => messages.at(-1)!.role === "user").length;

  await gets(ADA, "hi, I'm Ada");
  const [reply] = await gets(ADA, "do go mouth", 2, [
    ...photo("attachment-1", "SECRET-CAT"),
    { ref: "attachment-movie", type: "video/quicktime", name: "attachment-1.mov", size: 10 },
  ]);
  assert.match(reply!.text, /who will see it/, said());
  assert.equal(turns(), 2);
  assert.deepEqual([files.received, lines("deleted.jsonl")], [[], []]);
  const checked = await gets(ADA, "yes", 2);
  assert.match(checked[1]!.text, /passed the check/);
  assert.deepEqual(files.received, [{ kind: "photo", bytes: "SECRET-CAT" }]);
  assert.deepEqual(lines("deleted.jsonl"), ["attachment-1"]);
  assert.doesNotMatch(JSON.stringify(lines("model.jsonl")), /SECRET-CAT|attachment-|storyteller_files/);
});
