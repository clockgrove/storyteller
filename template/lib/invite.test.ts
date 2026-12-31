import assert from "node:assert/strict";
import { test } from "node:test";

import { paragraphs } from "../app/paragraphs.ts";
import { invitationIn, textingEvents } from "./invite.ts";
import { troubleEvents } from "./trouble.ts";

const invite = { type: "tool", name: "world__invite", output: { forward: "Come and play.", sent: "It went out." } };

test("the browser shows an invitation apart from the reply, and nothing else of a tool call", () => {
  const act = { type: "tool", name: "world__act", output: { forward: "cave.stone" } };
  assert.deepEqual(paragraphs([invite, act, { type: "text", text: "There it is. " }]), ["Come and play.", "There it is."]);
  assert.deepEqual(paragraphs([act]), []);
  assert.deepEqual(paragraphs([{ ...invite, output: { ok: false, error: "no-invitation" } }]), [], "a refusal has none to show");
});

test("only a finished invite holds an invitation, and texting channels keep their notices of trouble", () => {
  assert.equal(invitationIn(invite), "Come and play.");
  assert.equal(invitationIn({ name: "world__invite" }), null);
  assert.equal(invitationIn(undefined), null);
  assert.deepEqual(Object.keys(textingEvents).sort(), [...Object.keys(troubleEvents), "call.settled"].sort());
});
