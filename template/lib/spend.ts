import { createHmac } from "node:crypto";

import { defineHarness, defineState } from "eve/experimental/harness";

import { ownersStore, type Store } from "./store.ts";

/** Model use allowed, in US dollars: in one chat in all, and for one person in a day (UTC) across chats. */
export const LIMITS = { thread: 1, person: 3 };
/** eve's own limit ends a chat and its game. It stays above the chat's limit, so it is only a backstop. */
export const BACKSTOP = 2;

export const THREAD_SPENT = "This chat has used all the storyteller time it has, so I can't answer here any more. Your game is kept just as it is.";
export const PERSON_SPENT = "You've played all you can for today, so I can't answer until tomorrow. Your game is kept just as it is.";

interface Sender {
  readonly authenticator: string;
  readonly principalId: string;
}

/** What one chat has spent, and what each person in it has spent today when there is no store. */
export interface Spent {
  thread: number;
  people: Record<string, Day>;
}
interface Day {
  day: string;
  usd: number;
}

export interface Ledger {
  get(): Spent;
  update(change: (spent: Spent) => Spent): void;
}

export const newSpent = (): Spent => ({ thread: 0, people: {} });

export function spending(options: { ledger: Ledger; store?: () => Store | undefined; limits?: typeof LIMITS; today?: () => string; secret?: () => string | undefined }) {
  const { ledger, store = () => undefined, limits = LIMITS, today = () => new Date().toISOString().slice(0, 10), secret = () => undefined } = options;
  // A person is kept under a keyed hash: a sender can be a phone number.
  const personOf = (sender: Sender | null) =>
    createHmac("sha256", secret() ?? "storyteller").update(`${sender?.authenticator ?? "none"}\n${sender?.principalId ?? ""}`).digest("base64url").slice(0, 22);
  const keyOf = (person: string) => `storyteller:spend:${person}`;

  async function dayOf(person: string): Promise<Day> {
    const kept = store();
    const day = kept ? JSON.parse((await kept.get(keyOf(person))) ?? "null") as Day | null : ledger.get().people[person];
    return day?.day === today() ? day : { day: today(), usd: 0 };
  }

  return {
    /** Adds one model call's cost to the chat's total and to the sender's total for today. */
    async record(sender: Sender | null, usd: number): Promise<void> {
      if (!(usd > 0)) return;
      // The chat's total comes first, so a store that fails can't lose it.
      ledger.update((now) => ({ ...now, thread: now.thread + usd }));
      const person = personOf(sender);
      const day = await dayOf(person);
      const spent = { day: day.day, usd: day.usd + usd };
      const kept = store();
      if (kept) await kept.set(keyOf(person), JSON.stringify(spent));
      else ledger.update((now) => ({ ...now, people: { ...now.people, [person]: spent } }));
    },
    /** What to tell the sender instead of answering, when the chat or they have reached a limit. */
    async stop(sender: Sender | null): Promise<string | null> {
      if (ledger.get().thread >= limits.thread) return THREAD_SPENT;
      if ((await dayOf(personOf(sender))).usd >= limits.person) return PERSON_SPENT;
      return null;
    },
  };
}

export const spend = spending({
  ledger: defineState("spend", newSpent),
  store: () => (process.env.STORYTELLER_SECRET?.length ?? 0) >= 16 ? ownersStore() : undefined,
  secret: () => process.env.STORYTELLER_SECRET || undefined,
});

/**
 * Before each model call, a chat or a person at a limit is told so, and the turn ends there without one.
 * The chat goes on, so its games are kept.
 */
export const limits = (ledger: Pick<typeof spend, "stop"> = spend) =>
  defineHarness({
    async next(ctx, below) {
      const action = await below();
      if (!("model" in action) || !action.model) return action;
      const told = await ledger.stop(ctx.session.auth.current);
      return told ? { settle: told } : action;
    },
  });
