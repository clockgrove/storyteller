import assert from "node:assert/strict";
import { test } from "node:test";

import { emptySessionView } from "eve/events";

import { explain } from "../app/problem.ts";
import { CANT_ANSWER, CHAT_FULL, troubleEvents } from "./trouble.ts";

// What eve reports today when the owner's model credit is gone.
const error = {
  code: "MODEL_CALL_FAILED",
  id: "205c169c-9c39",
  message: "AI Gateway requires a positive credit balance to process requests.",
  hint: "Add credits in the Vercel dashboard, then retry.",
};

async function texted(event: keyof typeof troubleEvents, data: object) {
  const sent: string[] = [];
  const thread = { post: async (text: string) => void sent.push(text) };
  await troubleEvents[event]({ data }, { channel: { thread }, view: emptySessionView() });
  return sent;
}

test("a failed turn is one plain text with no cause, and a good one is silent", async () => {
  assert.deepEqual(await texted("turn.settled", { outcome: "failed", error }), [CANT_ANSWER]);
  assert.deepEqual(await texted("turn.settled", { outcome: "completed" }), []);
  assert.deepEqual(await texted("session.ended", { outcome: "completed" }), []);
});

test("a chat that ended never says its game is safe", async () => {
  const [lost] = await texted("session.ended", { outcome: "failed", error });
  assert.doesNotMatch(lost ?? "", /safe|credit|error|gateway/i);
  assert.deepEqual(await texted("session.ended", { outcome: "failed", error: { code: "SESSION_USAGE_LIMIT_REACHED" } }), [CHAT_FULL]);
});

test("the browser says the same, and hides the cause too", async () => {
  const { SessionFailedError, TurnFailedError } = await import("eve/client/errors");
  assert.deepEqual(explain(new TurnFailedError("turn_0", error)), { text: CANT_ANSWER, over: false });
  const ended = explain(new SessionFailedError(error));
  assert.ok(ended.over);
  assert.doesNotMatch(ended.text, /safe|credit|gateway|MODEL/i);
});
