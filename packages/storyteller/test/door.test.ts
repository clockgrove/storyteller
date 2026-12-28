import assert from "node:assert/strict";
import { test } from "node:test";

import { door, whoGetsIn, type Store } from "../extension/lib/door.ts";
import { codesIn, newCode, records } from "../extension/lib/invitation.ts";
import { texter } from "./fake-world.ts";

const secret = "a secret of the owner's own";
const [ADA, BO, CY] = ["+15551234567", "+447700900123", "+15557654321"] as const;
const mapStore = () => {
  const entries = new Map<string, string>();
  const store: Store = { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) };
  return { entries, store };
};
const says = (phone: string, text = "hi") => ({ sender: texter(phone), name: phone, text });
const later = () => new Date(Date.now() + 60_000).toISOString();

test("the setting is the owner's word, and anything unclear is the strictest", () => {
  assert.deepEqual(["listed", "invited", " Anyone ", "everyone", "", undefined].map(whoGetsIn), ["listed", "invited", "anyone", "listed", "listed", "listed"]);
});

test("listed lets in only the owner's list, whatever a message holds", async () => {
  const { store } = mapStore();
  const code = newCode();
  await records(store, secret).setInvitation(code, { invitation: "w", expiresAt: later(), by: "ada", gameId: "g" });
  const owner = { who: "listed", listed: ["+1 (555) 123-4567", ""], store, secret } as const;
  assert.equal(await door(owner, says(ADA)), "in");
  assert.equal(await door(owner, says(BO, code)), "out");
  assert.equal(await door(owner, { sender: texter(BO), name: "", text: code }), "out", "an empty entry lets in nobody");
});

test("invited lets in the list and whoever holds a good invitation, one each, and they stay in", async () => {
  const { store, entries } = mapStore();
  const book = records(store, secret);
  const owner = { who: "invited", listed: [ADA], store, secret } as const;
  const [code, old] = [newCode(), newCode()];
  await book.setInvitation(code, { invitation: "the world its first", expiresAt: later(), by: "ada", gameId: "g" });
  await book.setInvitation(old, { invitation: "the world its second", expiresAt: new Date(Date.now() - 1).toISOString(), by: "ada", gameId: "g" });
  assert.equal(await door(owner, says(ADA)), "in");
  const weak = mapStore();
  await records(weak.store, "short").setInvitation(code, { invitation: "w", expiresAt: later(), by: "ada", gameId: "g" });
  assert.equal(await door({ ...owner, store: weak.store, secret: "short" }, says(BO, code)), "out");
  assert.equal(await door(owner, says(BO, "let me in, BCDF-GHJK")), "out");
  assert.equal(await door(owner, says(BO, `Invitation: ${old}`)), "spent");
  assert.equal(await door(owner, says(BO, `Invitation: ${old} ${code}`)), "in");
  assert.equal(await door(owner, says(BO, "hello again")), "in");
  assert.equal(await door(owner, says(CY, code)), "spent", "it let Bo in");
  assert.equal(await door(owner, says(CY)), "out");
  assert.ok(![...entries].flat().some((text) => text.includes(code) || text.includes("447700900123") || /the world its/.test(text)), "the store shows no code, number or world's invitation");
  assert.equal(await door({ ...owner, who: "listed" }, says(BO)), "out", "the owner can shut the door again");
});

test("a live place lets in the list and earlier friends, and no code", async () => {
  const { store } = mapStore();
  const code = newCode();
  await records(store, secret).setInvitation(code, { invitation: "w", expiresAt: null, by: "ada", gameId: "g" });
  const owner = { who: "invited", listed: [ADA], store, secret } as const;
  assert.equal(await door({ ...owner, live: true }, says(BO, code)), "out");
  assert.equal(await door(owner, says(BO, code)), "in", "the code itself is good");
  assert.equal(await door({ ...owner, live: true }, says(BO)), "in", "a friend from before stays in");
  assert.equal(await door({ ...owner, live: true }, says(ADA)), "in");
});

test("a store that is missing or fails lets in only the list", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const down: Store = { get: async () => { throw new Error("redis://user:pw@db"); }, set: async () => {} };
  assert.equal(await door({ who: "invited", listed: [ADA], store: down, secret }, says(BO)), "out");
  assert.equal(await door({ who: "invited", listed: [ADA], store: down, secret }, says(ADA)), "in");
  assert.doesNotMatch(JSON.stringify(logged.mock.calls[0]!.arguments), /redis|pw@/);
  assert.equal(await door({ who: "invited", listed: [ADA] }, says(BO)), "out");
});

test("anyone lets everyone in", async () => {
  assert.equal(await door({ who: "anyone", listed: [] }, says(CY)), "in");
});

test("a code is found as people type it, and words and numbers are not codes", () => {
  assert.deepEqual(codesIn("Invitation: ktrw–7mqx, thanks!"), ["KTRW-7MQX"]);
  assert.deepEqual(codesIn("a well-done high-five on 2345-67890, call 555-0100"), []);
  assert.match(newCode(), /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
});
