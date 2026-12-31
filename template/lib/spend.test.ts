import assert from "node:assert/strict";
import { test } from "node:test";

import { BACKSTOP, LIMITS, limits, newSpent, PERSON_SPENT, spending, THREAD_SPENT, type Ledger, type Spent } from "./spend.ts";
import type { Store } from "./store.ts";

const ann = { authenticator: "slack-webhook", principalId: "slack:T01:ANN" };
const bo = { authenticator: "twilio-webhook", principalId: "twilio:+15551234567" };

const ledger = (): Ledger & { spent: Spent } => ({
  spent: newSpent(),
  get() { return this.spent; },
  update(change) { this.spent = change(this.spent); },
});

test("a chat at its limit tells whoever writes, and asks no model", async () => {
  const spend = spending({ ledger: ledger(), limits: { thread: 1, person: 5 } });
  await spend.record(ann, 0.5);
  await spend.record(bo, 0.25);
  assert.equal(await spend.stop(ann), null);
  await spend.record(ann, 0.25);
  assert.equal(await spend.stop(bo), THREAD_SPENT);
  assert.equal(await spend.stop(ann), THREAD_SPENT);
});

test("a person at their limit is told, others play on, and the next day they can play again", async () => {
  let day = "2026-12-24";
  const entries = new Map<string, string>();
  const store: Store = { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) };
  const spend = spending({ ledger: ledger(), store: () => store, limits: { thread: 100, person: 1 }, today: () => day });
  await spend.record(bo, 1);
  assert.equal(await spend.stop(bo), PERSON_SPENT);
  assert.equal(await spend.stop(ann), null);
  // The store holds a person's total across chats: in another chat they are at the limit too.
  const elsewhere = spending({ ledger: ledger(), store: () => store, limits: { thread: 100, person: 1 }, today: () => day });
  assert.equal(await elsewhere.stop(bo), PERSON_SPENT);
  assert.ok([...entries].every(([key, value]) => !(key + value).includes("5551234567")), "a person is kept under a hash");
  day = "2026-12-25";
  assert.equal(await spend.stop(bo), null);
});

test("without a store, a person's total is kept in the chat", async () => {
  const kept = ledger();
  const spend = spending({ ledger: kept, limits: { thread: 100, person: 1 } });
  await spend.record(ann, 1.2);
  assert.equal(await spend.stop(ann), PERSON_SPENT);
  assert.equal(await spend.stop(bo), null);
  assert.equal(Object.keys(kept.spent.people).length, 1);
});

test("a store that fails does not lose what the chat has spent", async () => {
  const kept = ledger();
  const store: Store = { get: async () => { throw new Error("down"); }, set: async () => {} };
  await assert.rejects(spending({ ledger: kept, store: () => store }).record(ann, 0.5));
  assert.equal(kept.spent.thread, 0.5);
});

test("at a limit the turn settles with the notice instead of failing, so the chat and its game are kept", async () => {
  const [layer] = limits({ stop: async (sender) => (sender?.principalId === bo.principalId ? PERSON_SPENT : null) }).layers;
  const next = (current: typeof ann, action: object) =>
    layer!.next!({ reason: "input", session: { id: "chat-1", auth: { current, initiator: current } } } as never, async () => action as never);
  assert.deepEqual(await next(bo, { model: true }), { settle: PERSON_SPENT });
  assert.deepEqual(await next(ann, { model: true }), { model: true });
  assert.deepEqual(await next(bo, { settle: "done" }), { settle: "done" }, "only a model call is held back");
  assert.ok(BACKSTOP > LIMITS.thread, "eve's own limit, which ends the chat, is never reached first");
});
