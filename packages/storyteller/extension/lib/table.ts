/**
 * Every player's game in a conversation. Each message plays the game of the person eve recorded as its
 * sender, kept in the owner's store when there is one, otherwise in the conversation's saved state.
 */

import { act as actIn, ask, newThread, startGame, type Slot, type Thread, type Wish } from "./game.ts";
import { actLive, enter, lookLive, news } from "./live.ts";
import { playerOf, seatOf, type Sender } from "./player.ts";
import { seal, unseal } from "./seal.ts";
import type { Json } from "./world.ts";

/** Where the owner keeps games: any async key-value store of strings, such as Redis or a database table. */
export interface Store {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string): Promise<unknown>;
}

export interface TableConfig {
  readonly url: string;
  readonly store?: Store | undefined;
  readonly secret?: string | undefined;
  /** Players enter the world's shared, live place instead of games of their own. */
  readonly live?: boolean | undefined;
}

/** One player's game, and how many times the chat had been shortened when it was saved. */
interface Seat {
  thread: Thread;
  shortened: number;
}

/** What the conversation's saved state holds. */
export interface Kept {
  /** Each player's game by seat, when there is no store. */
  seats: Record<string, Seat>;
  /** How many times eve has shortened this chat. A game saved before the last time is told its places again. */
  shortened: number;
}

export const newKept = (): Kept => ({ seats: {}, shortened: 0 });

/** The part of an eve state handle this file needs. */
export interface Saved {
  get(): Kept;
  update(change: (kept: Kept) => Kept): void;
}

/** The part of a tool's context this file reads: who sent the message being answered, and nothing the model wrote. */
export interface SeatContext {
  readonly session: {
    readonly id: string;
    readonly auth: { readonly current: Sender | null; readonly steeredBy?: readonly Sender[] | undefined };
  };
}

export interface TurnContext extends SeatContext {
  readonly session: SeatContext["session"] & { readonly turn: { readonly sequence: number } };
  readonly abortSignal?: AbortSignal;
}

/** Hides who plays when the owner set no secret. Without a store nothing leaves the conversation anyway. */
const NO_SECRET = "storyteller";

const refuse = (error: string, reason: string): Json => ({ ok: false, error, reason });
const UNSAVED = refuse("store-unreachable", "The player's game could not be read or saved just now. Tell them, and that they can try again soon.");

const UNSAVED_AFTER = refuse(
  "store-unwritable",
  "The world may or may not have done this, but the player's game could not be saved just now. Tell them, and that they should look before trying it again.",
);
const LOCKED = refuse(
  "game-unreadable",
  "The player's saved game can no longer be opened, so it can't be played. Tell them, and offer to start a new one, which replaces it.",
);

class StoreError extends Error {}

export function table(config: () => TableConfig, saved: Saved) {
  const secret = () => config().secret ?? NO_SECRET;
  /** A guest in the live world is another seat, so turning `live` on or off leaves private games as they were. */
  const seatIn = (ctx: SeatContext) => `${config().live ? "live-" : ""}${seatOf(playerOf(ctx.session.auth.current), secret())}`;
  const keyOf = (seat: string, ctx: SeatContext) => `storyteller:game:${seat}:${ctx.session.id}`;

  /** The store's copy holds the token sealed. One that won't open, after a new secret or an alteration, is marked locked. */
  const write = (seat: Seat) => {
    const { game } = seat.thread;
    return JSON.stringify({ ...seat, thread: { ...seat.thread, game: game && { ...game, token: seal(game.token, secret()) } } });
  };
  const read = (text: string | null | undefined): (Seat & { locked: boolean }) | undefined => {
    if (!text) return undefined;
    const seat = JSON.parse(text) as Seat;
    const { game } = seat.thread;
    const token = game ? unseal(game.token, secret()) : null;
    const locked = game !== null && token === null;
    return { ...seat, locked, thread: { ...seat.thread, game: game && token !== null ? { ...game, token } : null } };
  };

  async function load(ctx: SeatContext): Promise<{ seat: string; thread: Thread; locked: boolean }> {
    const seat = seatIn(ctx);
    const { store } = config();
    let kept: (Seat & { locked?: boolean }) | undefined;
    try {
      kept = store ? read(await store.get(keyOf(seat, ctx))) : saved.get().seats[seat];
    } catch {
      // The store's error is dropped: it can quote the key or the record.
      throw new StoreError();
    }
    const thread = kept?.thread ?? newThread();
    const told = !kept || kept.shortened === saved.get().shortened;
    return { seat, locked: kept?.locked === true, thread: told ? thread : { ...thread, known: { ...thread.known, described: [] } } };
  }

  async function save(ctx: SeatContext, seat: string, thread: Thread): Promise<void> {
    const kept: Seat = { thread, shortened: saved.get().shortened };
    const { store } = config();
    if (!store) return saved.update((all) => ({ ...all, seats: { ...all.seats, [seat]: kept } }));
    try {
      await store.set(keyOf(seat, ctx), write(kept));
    } catch {
      throw new StoreError();
    }
  }

  /**
   * Runs one tool call on the sender's own game, one call at a time per conversation. A saved game that
   * won't open is refused rather than played as none, unless the call starts a new game (`fresh`).
   */
  const play = (ctx: SeatContext, run: (slot: Slot) => Promise<Json>, fresh = false): Promise<Json> =>
    inOrder(ctx.session.id, async () => {
      let ran = false;
      try {
        const { seat, thread, locked } = await load(ctx);
        if (locked && !fresh) return LOCKED;
        let now = thread;
        const slot: Slot = { get: () => now, update: (change) => void (now = change(now)) };
        try {
          ran = true;
          return await run(slot);
        } finally {
          // A call that changed nothing leaves the record alone, even one that won't open.
          if (now !== thread) await save(ctx, seat, now);
        }
      } catch (error) {
        if (error instanceof StoreError) return ran ? UNSAVED_AFTER : UNSAVED;
        throw error;
      }
    });

  return {
    start: (ctx: TurnContext) =>
      play(ctx, (slot) => config().live
        ? enter(config().url, slot, ctx.abortSignal)
        : startGame(config().url, slot, ctx.session.turn.sequence, (ctx.session.auth.steeredBy ?? []).length > 0), true),
    act: (wishes: Wish[], ctx: TurnContext) =>
      play(ctx, (slot) => (config().live ? actLive : actIn)(config().url, slot, wishes, ctx.abortSignal)),
    call: (tool: string, args: Json, ctx: TurnContext) =>
      play(ctx, (slot) => config().live ? lookLive(config().url, slot, ctx.abortSignal) : ask(config().url, slot, tool, args, ctx.abortSignal)),
    /** What went on around the sender since their last message, for a turn that does nothing. Null in a private game, which waits. */
    news: async (ctx: TurnContext): Promise<Json | null> =>
      config().live ? play(ctx, (slot) => news(config().url, slot, ctx.abortSignal)) : null,
    /** The sender's game as it stands, or null. */
    game: async (ctx: SeatContext) => (await load(ctx).catch(() => null))?.thread.game ?? null,
    /** eve shortened the chat, so every game's places are told again. */
    shortened: () => saved.update((kept) => ({ ...kept, shortened: kept.shortened + 1 })),
  };
}

// The model can ask for several tools at once. The world gets one call at a time, in order.
const queues = new Map<string, Promise<unknown>>();
async function inOrder<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
  const result = (queues.get(sessionId) ?? Promise.resolve()).then(run);
  const settled = result.then(() => {}, () => {});
  queues.set(sessionId, settled);
  try {
    return await result;
  } finally {
    if (queues.get(sessionId) === settled) queues.delete(sessionId);
  }
}
