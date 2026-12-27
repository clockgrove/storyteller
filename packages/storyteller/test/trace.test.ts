import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { table, type Store } from "../extension/lib/table.ts";
import type { Json } from "../extension/lib/world.ts";
import { fakeWorld, from, savedState, texter, type FakeWorld } from "./fake-world.ts";

let world: FakeWorld;
before(async () => void (world = await fakeWorld()));
after(() => world.close());

const PHONES = ["+15551234567", "+447700900123"];
// The world itself mentions a number, as a world's text might.
const ASIDE_PHONE = "+1 (555) 987-6543";

/**
 * Two people texting one storyteller, and the model's side scripted: which tool it calls for each
 * message, and a reply that repeats everything the tool told it, the worst a model could do.
 */
const script: { who: number; tool: "start" | "act" | "look" | "recap"; wishes?: { do: string }[] }[] = [
  { who: 0, tool: "start" },
  { who: 1, tool: "start" },
  { who: 0, tool: "act", wishes: [{ do: "take rock" }] },
  { who: 1, tool: "look" },
  { who: 1, tool: "act", wishes: [{ do: "wait" }, { do: "go north" }] },
  { who: 0, tool: "recap" },
  { who: 0, tool: "start" },
  { who: 1, tool: "act", wishes: [{ do: "try: call me back" }] },
];

test("a saved two-player trace holds no token, game id or phone number", async () => {
  world.aside = `Call ${ASIDE_PHONE} if lost.`;
  const entries = new Map<string, string>();
  const store: Store = { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) };
  const players = table(() => ({ url: world.url, store, secret: "a secret of the owner's own" }), savedState());
  const senders = PHONES.map(texter);

  const trace: { turn: number; read: Json; reply: string }[] = [];
  const logged: string[] = [];
  const kinds = ["log", "info", "warn", "error", "debug"] as const;
  const kept = kinds.map((kind) => console[kind]);
  kinds.forEach((kind) => (console[kind] = (...args: unknown[]) => void logged.push(args.map(String).join(" "))));
  try {
    for (const [turn, step] of script.entries()) {
      const ctx = from(senders[step.who]!, turn);
      const read = step.tool === "start" ? await players.start(ctx)
        : step.tool === "act" ? await players.act(step.wishes!, ctx)
        : await players.call(step.tool, {}, ctx);
      trace.push({ turn, read, reply: `Here is what happened: ${JSON.stringify(read)}` });
    }
  } finally {
    kinds.forEach((kind, n) => (console[kind] = kept[n]!));
  }

  const file = join(mkdtempSync(join(tmpdir(), "storyteller-trace-")), "trace.json");
  writeFileSync(file, JSON.stringify({ trace, logged }, null, 2));
  const saved = readFileSync(file, "utf8");

  assert.equal(world.games.length, 2, "both players played");
  assert.ok(world.calls.some((call) => call.name === "play_act"), "actions reached the world");
  assert.ok(trace.some(({ read }) => JSON.stringify(read).includes("Call [hidden] if lost.")), "the world's number was in its answers, and hidden");
  const digits = (text: string) => text.replace(/\D/g, "");
  const savedDigits = digits(saved);
  for (const { gameId, token, guestId } of world.games) {
    for (const secret of [gameId, token, guestId]) assert.ok(!saved.includes(secret), `${secret.slice(0, 4)}… is in the trace`);
  }
  for (const phone of [...PHONES, ASIDE_PHONE]) {
    assert.ok(!saved.includes(phone) && !savedDigits.includes(digits(phone).slice(-7)), "a phone number is in the trace");
  }
});
