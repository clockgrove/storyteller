/** Leaving and finding a photo in a texting thread, with the template as it ships (eve-app.ts) and a world that takes files. */

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { eveApp } from "./eve-app.ts";
import { fakeCave } from "./fake-cave.ts";
import { fakeFiles, SEEN_BY } from "./fake-files.ts";

const ADA = "+15551234567";

test("by text, a message's words and photo are one turn, the check is told, and the photo they left comes back as a picture", { timeout: 120_000 }, async (t) => {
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
  const [notice, reply] = await gets(ADA, "do go mouth", 2, photo("attachment-1", "SECRET-CAT"));
  assert.ok(notice!.text.includes(SEEN_BY), said());
  assert.match(reply!.text, /Wind at the cave mouth.*gone nowhere yet/s, "one reply tells of the move and the photo");
  assert.equal(turns(), 2);
  assert.deepEqual([files.desk, lines("deleted.jsonl")], [[], []]);

  const [checking, passed] = await gets(ADA, "yes", 2);
  assert.match(checking!.text, /being passed on and checked now/);
  assert.match(passed!.text, /^About your photo: it passed the check/);
  assert.deepEqual([files.desk, lines("deleted.jsonl")], [[{ kind: "photo", bytes: "SECRET-CAT" }], ["attachment-1"]]);

  const both = await gets(ADA, "do go stairs, go mouth", 2, photo("attachment-2", "SECRET-DOG"));
  assert.match(both[0]!.text, /"place":"mouth".*being passed on/s);
  assert.match(both[1]!.text, /^About your photo: it passed/);
  assert.equal(turns(), 4);

  await gets(ADA, "do leave your photo here");
  const [found] = await gets(ADA, "do view photograph");
  assert.deepEqual([found!.picture?.type, found!.picture?.alt, found!.picture?.start], ["image/jpeg", "A picture of SECRET-CAT.", "SECRET-CAT"], said());

  // The words of a found photo hold its bytes here, so only the one never viewed can show that no file was read.
  const model = JSON.stringify(lines("model.jsonl"));
  assert.match(model, /They sent a photo with this message/);
  assert.doesNotMatch(model, /SECRET-DOG|attachment-|storyteller_files|v1\\*\.[\w-]{16}\\*\./, "the model gets no file, reference or ticket");

  const film = await gets(ADA, "look at this", 1, [{ ref: "attachment-3", type: "video/mp4", name: "a.mp4", size: 9 }]);
  assert.match(film[0]!.text, /photos and voice memos here, and no other files/);
  assert.equal(turns(), 6, "and it starts no turn");
});
