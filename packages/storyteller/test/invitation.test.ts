import assert from "node:assert/strict";
import { test } from "node:test";

import { othersIn, wording, type Others } from "../extension/lib/invitation.ts";
import { table } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import { fakeCave } from "./fake-cave.ts";
import { from, savedState, texter } from "./fake-world.ts";

const playing = ["Ada", "Bo", "Cy", "Dee", "Eli", "Flo", "Gia", "Hal", "Ivy"];
const invited = ["Jo", "Kit", "Lou", "Mo", "Ned", "Oli", "Pia", "Quin", "Ray"];
const line = (others: Others) => wording("code", undefined, null, others).match(/Invitation: (.+)/)![1]!;

test("roundtrip keeps the ninth name in each group without warning of omissions", () => {
  const sent = line({ playing, invited });
  assert.equal(sent, `code (in the game: ${playing.join(", ")}; also invited: ${invited.join(", ")})`);
  const read = othersIn(sent);
  assert.deepEqual(read.playing, playing);
  assert.deepEqual(read.invited, invited);
});

test("overflow in either group leaves a warning instead of a tenth name", () => {
  for (const group of ["playing", "invited"] as const) {
    const names = { playing, invited };
    const sent = line({ ...names, [group]: [...names[group], "Sam"] });
    assert.equal(sent, `code (in the game: ${playing.join(", ")}; also invited: ${invited.join(", ")}; and more)`);
    const read = othersIn(sent);
    assert.deepEqual(read.playing, playing);
    assert.deepEqual(read.invited, invited);
  }
});

test("overflow reaches the joining friend alongside the warning about later invitations", async (t) => {
  const cave = await fakeCave();
  t.after(() => cave.close());
  const inviter = table(() => ({ url: cave.url }), savedState());
  const ada = texter("+15551234567");
  await inviter.start(from(ada, 0), "Ada");
  for (const [i, name] of [...invited, "Sam"].entries()) {
    await inviter.invite(from(ada, i + 1), undefined, {}, name);
  }
  const { forward } = await inviter.invite(from(ada, 11), undefined, {}, "Bo");
  const given = String(forward).match(/Invitation: (.+)/)![1]!;
  const friend = table(() => ({ url: cave.url }), savedState());
  const joined = await friend.join(from(texter("+447700900123"), 0, "chat-2"), given, "Bo");
  const told = joined.tellThemFirst as Json;
  assert.match(String(told.note), /The invitation left out some names/);
  assert.match(String(told.note), /Someone invited after that may be in the game too/);
  assert.deepEqual(told.mayAlsoBeInThisGame, invited);
});
