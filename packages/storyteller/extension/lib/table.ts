/**
 * Every player's game in a conversation. Each message plays the game of the person eve recorded as its
 * sender, kept in the owner's store when there is one, otherwise in the conversation's saved state.
 */

import type { awayNews, Choice } from "./away.ts";
import { filesFor, findsFor, mediaFor, type Card, type Invites, type Shows } from "./card.ts";
import type { WhoGetsIn } from "./door.ts";
import { answered, filesOf, newFiles, refresh, remove, takeIn } from "./files.ts";
import { invitation, newThread, type Slot, type Thread, type Wish } from "./game.ts";
import { codesIn, nameFor, newCode, othersFor, othersIn, records, wording, type Invitation, type People, type Store } from "./invitation.ts";
import { actLive, ask, begin, enter, news as newsLive } from "./live.ts";
import { playerOf, seatOf, type Sender } from "./player.ts";
import { askForPass, NONE, UNASKED, type Kind, type Pass } from "./pass.ts";
import { seal, unseal } from "./seal.ts";
import { due, newShowing, opened, type Pair, type Showing } from "./showing.ts";
import { sealTicket, withTicket } from "./ticket.ts";
import type { Found, GameAt } from "./world-files.ts";
import type { Json } from "./world.ts";

export type { Store };

export interface TableConfig {
  readonly url: string;
  readonly store?: Store | undefined;
  readonly secret?: string | undefined;
  readonly door?: WhoGetsIn | undefined;
  /** Players enter the world's shared, live place instead of games of their own. */
  readonly live?: boolean | undefined;
  readonly away?: ReturnType<typeof awayNews> | undefined;
  /** The world's media desk. Without one, everything comes in words. */
  readonly desk?: string | undefined;
  readonly cards?: Record<string, Card> | undefined;
}

/** What a player wants of pictures and sound. Anything left out stays as it is. */
export interface MediaWish {
  readonly pictures?: "on" | "off" | undefined;
  readonly sound?: "on" | "off" | undefined;
  /** Hear the place once, now. */
  readonly play?: boolean | undefined;
}

/** The player's answer to the notice about their files, or what they want deleted. */
export interface FilesWish {
  readonly agree?: boolean | undefined;
  /** A thing by its name, or "all". */
  readonly remove?: string | undefined;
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
  readonly conversation?: { readonly channel: { readonly kind?: string | undefined } } | undefined;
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

/** The world is asked about media while the player waits for their words. */
const PASS_WAIT_MS = 4_000;
/** A pass lives ten minutes and has to outlast a clip's three minutes. */
const PASS_KEPT_MS = 7 * 60_000;
const PASS_RETRY_MS = 60_000;

/** For an invitation that came without its names. */
const OTHERS_UNKNOWN = "Whoever sent them the invitation, and maybe other friends that person let in. Say that there may be others.";
/** An invitation's names are from when it was made, and the world lists nobody. */
const OTHERS_SINCE = "These are from when the invitation was made. Someone invited after that may be in the game too.";

const OWNER_LISTS = "Only people the owner has listed get an answer here. Tell them to have the owner add their friend first.";

/** A live world is one place for everyone, so an invitation, which is to a private game, has nothing to open there. */
/** Media never costs the player their words, so a failure is one line for the owner. */
const noTicket = (error: unknown) => {
  console.error(`The storyteller could not make a ticket for pictures and sound (${error instanceof Error ? error.name : "unknown"}).`);
  return null;
};
const NONE_TO_JOIN = refuse(
  "no-private-games",
  "That invitation is to a private game, and there are none here now: everyone shares one live place. Let them in with the start tool instead, and say so.",
);

class StoreError extends Error {}

/** The dormant media pipeline needs a game that can issue passes and receive uploads. */
interface MediaGame {
  startGame(url: string, slot: Slot, turn: number, steered: boolean, called?: string): Promise<Json>;
  joinGame(url: string, slot: Slot, turn: number, steered: boolean, invitation: string, called?: string): Promise<Json>;
  invitation: typeof invitation;
  news: typeof newsLive;
  act(url: string, slot: Slot, wishes: Wish[], signal?: AbortSignal, opens?: (found: Found) => void): Promise<Json>;
  check(url: string, slot: Slot, signal?: AbortSignal): Promise<void>;
  ask: typeof ask;
}

export function table(config: () => TableConfig, saved: Saved, mediaGame?: MediaGame) {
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
    // A game saved by an earlier version lacks what was added since.
    const thread = { ...newThread(), ...kept?.thread };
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
   * In a shared game, every answer begins with what the others did that this player perceived.
   */
  const play = (ctx: TurnContext, run: (slot: Slot, seat: string) => Promise<Json>, fresh = false): Promise<Json> =>
    inOrder(ctx.session.id, async () => {
      let ran = false;
      try {
        const { seat, thread, locked } = await load(ctx);
        if (locked && !fresh) return LOCKED;
        const shows = showsIn(ctx);
        const turn = ctx.session.turn.sequence;
        const takes = mediaGame && filesFor(config(), channelOf(ctx));
        const files = takes || mediaGame && findsFor(config(), channelOf(ctx)) !== null;
        const begun = shows || files
          ? {
              ...thread,
              ...(shows ? { showing: opened(thread.showing ?? newShowing(), turn, Date.now()) } : {}),
              ...(files ? { files: thread.files ?? newFiles() } : {}),
            }
          : thread;
        let now = begun;
        const slot: Slot = { get: () => now, update: (change) => void (now = change(now)) };
        try {
          ran = true;
          // A live world's own answers hold what went on.
          const since = mediaGame && !config().live ? await mediaGame.news(config().url, slot, ctx.abortSignal) : {};
          const at = gameAt(slot);
          const theirs = takes && at ? await refresh(at, slot, turn, ctx.abortSignal) : {};
          const played = await run(slot, seat);
          // After the call, which may have begun the game that the file is for.
          const taken = takes ? await takeIn(gameAt(slot), slot, turn, filesOf(ctx.session.auth.current, secret()), ctx.abortSignal) : {};
          const ofFiles = [played.files, taken.files].filter((said) => typeof said === "string").join(" ");
          const told = { ...since, ...theirs, ...played, ...taken, ...(ofFiles ? { files: ofFiles } : {}) };
          return shows || files ? withTicket(told, await ticketFor(slot, ctx, seat, shows).catch(noTicket)) : told;
        } finally {
          // A call that changed nothing leaves the record alone, even one that won't open.
          if (now !== begun || (begun !== thread && !locked)) await save(ctx, seat, now);
        }
      } catch (error) {
        if (error instanceof StoreError) return ran ? UNSAVED_AFTER : UNSAVED;
        throw error;
      }
    });

  const channelOf = (ctx: TurnContext) => ctx.conversation?.channel.kind;
  const showsIn = (ctx: TurnContext) => mediaGame ? mediaFor(config(), channelOf(ctx)) : null;
  const gameAt = (slot: Slot): GameAt | null => {
    const { game } = slot.get();
    return game?.gameId ? { mcp: config().url, gameId: game.gameId, token: game.token } : null;
  };

  /** Keeps the pass to what the player found for this turn's ticket, sealed like all else that opens something. */
  const opensIn = (slot: Slot, ctx: TurnContext) =>
    findsFor(config(), channelOf(ctx)) === null
      ? undefined
      : (found: Found) => {
          const sealed = seal(JSON.stringify(found), secret());
          slot.update((thread) => ({ ...thread, files: thread.files && { ...thread.files, found: { turn: ctx.session.turn.sequence, sealed } } }));
        };

  /** What was found in this turn, where the channel can show it. Turning pictures off leaves a photo to its words. */
  function foundIn(slot: Slot, ctx: TurnContext): Found | null {
    const { files, showing } = slot.get();
    const finds = findsFor(config(), channelOf(ctx));
    const text = files?.found?.turn === ctx.session.turn.sequence ? unseal(files.found.sealed, secret()) : null;
    if (!finds || text === null) return null;
    const found = JSON.parse(text) as Found;
    const shown = found.medium === "photograph" ? finds.pictures && showing?.pictures !== false : finds.sound;
    return shown ? found : null;
  }

  /** The world's pass, from this thread while it is good. Null when the world gives none or can't be asked. */
  async function passIn(slot: Slot): Promise<Pass> {
    const { game, showing } = slot.get();
    if (!game?.gameId || !showing) return NONE;
    const kept = showing.pass;
    if (kept && kept.until > Date.now()) return { pass: kept.sealed && unseal(kept.sealed, secret()), refused: kept.refused };
    const asked = await askForPass(config().url, game.gameId, game.token, AbortSignal.timeout(PASS_WAIT_MS));
    const found = asked ?? UNASKED;
    const pass = { until: Date.now() + (asked ? PASS_KEPT_MS : PASS_RETRY_MS), sealed: found.pass && seal(found.pass, secret()), refused: found.refused };
    slot.update((thread) => ({ ...thread, showing: thread.showing && { ...thread.showing, pass } }));
    return found;
  }

  /**
   * What the channel is to send for the message so far. Each tool call in a message gives a new one, which stands
   * for all before it. One with nothing in it still tells the channel that an older painting is out of date.
   */
  async function ticketFor(slot: Slot, ctx: TurnContext, seat: string, shows: Shows | null): Promise<string | null> {
    const { showing, game, files } = slot.get();
    if (!game) return null;
    const found = foundIn(slot, ctx);
    const sending = files?.sending.turn === ctx.session.turn.sequence ? files.sending.uploads : [];
    const own = { thread: keyOf(seat, ctx), desk: config().desk ?? null, game: found || sending.length > 0 ? gameAt(slot) : null, sending, found };
    if (!showing || !shows) {
      return own.game && sealTicket({ ...own, pass: null, react: false, picture: null, clip: null, voiced: null, silent: null }, secret());
    }
    const wants = (now: Showing) => {
      const all = due({ ...now, pictures: now.pictures && shows.pictures });
      return shows.sound ? all : { ...all, clip: false, voiced: false };
    };
    let want = wants(showing);
    let media: Pass | null = null;
    if (want.picture || want.clip || want.voiced) {
      media = await passIn(slot);
      // A return, or a clip that was asked for, may come with no answer from the world yet.
      if (media.pass && !showing.turn.answer) await mediaGame?.check(config().url, slot, ctx.abortSignal);
      want = wants(slot.get().showing!);
    }
    const { turn } = slot.get().showing!;
    const may = (kind: Kind) => media?.pass && !media.refused[kind];
    const pair: Pair | null = turn.answer && { answer: turn.answer, before: turn.before };
    return sealTicket({
      ...own, pass: media?.pass ?? null, react: want.react && !found,
      // One message gets one picture, and the photo they found is it.
      picture: found?.medium !== "photograph" && want.picture && pair && may("picture") ? { ...pair, ...want.picture } : null,
      clip: want.clip && pair && may("ambient_sound") ? { ...pair, asked: turn.asked } : null,
      voiced: want.voiced && may("voice") ? turn.acted ?? pair : null,
      silent: (want.voiced && media?.pass && media.refused.voice) || null,
    }, secret());
  }

  /** Turns the player's pictures or sound off or on, or plays the place once, and says what they will get. */
  async function mediaIn(slot: Slot, ctx: TurnContext, { pictures, sound, play: once }: MediaWish): Promise<Json> {
    const shows = showsIn(ctx);
    if (!shows) return refuse("words-only", "Pictures and sound don't come here. Tell them it all comes in words.");
    if (once && !slot.get().game) return refuse("no-game", "No game has started in this conversation, so there is nothing to hear. Start one.");
    slot.update((thread) => {
      const was = thread.showing!;
      return { ...thread, showing: { ...was, pictures: pictures ? pictures === "on" : was.pictures, sound: sound ?? was.sound, turn: { ...was.turn, asked: was.turn.asked || once === true } } };
    });
    const now = slot.get().showing!;
    const wanted: [boolean, boolean, Kind][] = [
      [pictures === "on", shows.pictures, "picture"], [sound === "on", shows.sound, "voice"], [once === true, shows.sound, "ambient_sound"],
    ];
    const asking = slot.get().game !== null && wanted.some(([wants, can]) => wants && can);
    const { refused } = asking ? await passIn(slot) : { refused: {} as Pass["refused"] };
    const cannot = wanted.flatMap(([wants, can, kind]) => (!wants ? [] : !can ? ["This app can't show it, so it comes in words."] : refused[kind] ?? []));
    return {
      pictures: now.pictures ? "on" : "off",
      sound: { off: "off, except when they ask to hear the place", some: "a clip of the place when they come back after a while, or when they ask", on: "on: a clip with each message too" }[now.sound],
      ...(cannot.length > 0 ? { cannot: [...new Set(cannot)] } : {}),
      ...(sound === "on" && shows.sound && !refused.voice ? { ai: "Tell them that AI makes the voices and sound in each message's clip." } : {}),
      ...(once && shows.sound && !refused.ambient_sound ? { playing: "A clip of the place comes as a message of its own after your reply." } : {}),
      reply: "Say in a few words what they get now. Nothing happened in the place.",
    };
  }

  /** Takes the player's yes or no to the notice about their files, or deletes what they brought. */
  async function photosIn(slot: Slot, ctx: TurnContext, wish: FilesWish): Promise<Json> {
    if (!mediaGame || !filesFor(config(), channelOf(ctx))) return refuse("words-only", "Photos and recordings can't be sent here. Tell them to say it in words.");
    const at = gameAt(slot);
    if (!at) return refuse("no-game", "No game has started in this conversation. Start one.");
    // A thing is named as the player's last look had it, which a shared game forgets with each message.
    if (wish.remove !== undefined && !slot.get().scene) await mediaGame?.check(config().url, slot, ctx.abortSignal);
    return {
      ...(wish.agree === undefined ? {} : await answered(at, slot, ctx.session.turn.sequence, steered(ctx), wish.agree, ctx.abortSignal)),
      ...(wish.remove === undefined ? {} : await remove(at, slot, wish.remove, ctx.abortSignal)),
    };
  }

  const steered = (ctx: TurnContext) => (ctx.session.auth.steeredBy ?? []).length > 0;
  const kept = () => {
    const { store } = config();
    return store && records(store, secret());
  };

  /**
   * An invitation to the sender's game, as `forward`, for the channel to post on its own. The sender passes it
   * on: nothing here knows or reaches the friend. With a store it carries a short code, without one the world's own.
   */
  async function inviteIn(slot: Slot, seat: string, called: string | undefined, invites: Invites, friend: string | undefined, signal?: AbortSignal): Promise<Json> {
    const made = await (mediaGame?.invitation ?? invitation)(config().url, slot, signal);
    if ("refused" in made) return made.refused;
    const { game, called: known, met, invited } = slot.get();
    // Only a private game gets here, and it has an id.
    const gameId = game!.gameId!;
    const book = kept();
    let code = made.invitation;
    let name = known;
    let others;
    if (!book) {
      // Only who started the game can invite, so this thread knows of every friend it was opened to, and the world
      // calls them "Visitor 1" when they gave no name.
      name ??= called ?? null;
      const guest = nameFor(friend);
      others = othersFor(nameFor(name) ?? "Visitor 1", met, invited, guest);
      const again = guest !== null && invited.some((other) => other?.toLowerCase() === guest.toLowerCase());
      slot.update((thread) => ({ ...thread, called: name, invited: again ? invited : [...invited, guest] }));
    } else {
      code = newCode();
      try {
        const people = (await book.people(gameId)) ?? { starter: seat, names: [known ?? "Visitor 1"], aliases: {} };
        // The world numbers someone who started without a name. Their friends can still know who it is.
        if (called && !known && people.starter === seat) {
          people.names[0] = called;
          people.aliases = { "Visitor 1": called };
        }
        name ??= people.starter === seat ? people.names[0]! : null;
        await book.setPeople(gameId, people);
        await book.setInvitation(code, { ...made, by: seat, gameId });
      } catch {
        return UNSAVED;
      }
    }
    const { door } = config();
    return {
      forward: wording(code, invites.to, made.expiresAt, others),
      sent: "The invitation has gone out in this chat as a message of its own, just above your reply. Say it is there to forward to one friend, who joins by sending it here. Don't repeat it, and don't offer to send it yourself.",
      ...(name ? { friendSees: name } : {}),
      ...(invites.door && (door === "listed" || (door === "invited" && !book)) ? { owner: OWNER_LISTS } : {}),
    };
  }

  /** Why there is no invitation in a live world, and how a friend gets in. */
  const noneToInviteTo = (invites: Invites): Json => ({
    ...refuse("no-invitation-needed", "Everyone here shares one live place, so there is no game to invite a friend to, and no invitation was made. Tell them their friend comes in by writing to the storyteller themselves."),
    // No invitation can let a friend in, so with `invited` too the owner has to list them.
    ...(invites.door && config().door && config().door !== "anyone" ? { owner: OWNER_LISTS } : {}),
  });

  /** Puts the sender in the game the invitation is for, with all a joining friend must be told. */
  async function joinIn(slot: Slot, seat: string, ctx: TurnContext, given: string, called: string | undefined): Promise<Json> {
    const book = kept();
    const code = codesIn(given)[0];
    let found: Invitation | null = null;
    let people: People | null = null;
    try {
      if (book && code) found = await book.invitation(code);
      if (book && found) people = await book.people(found.gameId);
    } catch {
      return UNSAVED;
    }
    if (found?.by === seat) return refuse("own-invitation", "This is their own invitation, for a friend. Tell them to forward it instead.");
    if (found && (found.used || (found.takenBy && found.takenBy !== seat))) {
      return refuse("invitation-refused", "Someone has already used this invitation. Say so, and that their friend can ask for a new one.");
    }
    // Without the store's list, the names came with the invitation.
    const carried = people ? null : othersIn(given);
    const others = people?.names ?? carried!.playing;
    if (called && others.some((name) => name.toLowerCase() === called.toLowerCase())) {
      return refuse("name-taken", "Someone in the game already has that name. Ask what else they want to be called.");
    }
    const invited = found?.invitation ?? given.match(/[\w-]{20,}/)?.[0] ?? given.trim();
    const joined = mediaGame
      ? await mediaGame.joinGame(config().url, slot, ctx.session.turn.sequence, steered(ctx), invited, called)
      : await begin(config().url, slot, ctx.session.turn.sequence, steered(ctx), called, invited, ctx.abortSignal);
    if (joined.error) return joined;
    if (book && code && found) {
      try {
        await book.setInvitation(code, { ...found, takenBy: seat, used: true });
        if (people) await book.setPeople(found.gameId, { ...people, names: [...others, called ?? `Visitor ${others.length + 1}`] });
      } catch {
        // They are in the game. The world itself refuses this invitation a second time.
      }
    }
    return {
      ...joined,
      tellThemFirst: {
        ai: "An AI runs this world and tells its story.",
        alsoInThisGame: others.length > 0 ? others : OTHERS_UNKNOWN,
        ...(carried?.invited.length ? { mayAlsoBeInThisGame: carried.invited } : {}),
        ...(carried && others.length > 0 ? { note: OTHERS_SINCE } : {}),
        othersSee: `${called ? `The name ${called}` : "A number for a name, such as Visitor 2, since they gave none"}, and, when in the same place, what they do and say there and when they come and go. Not what they write here.`,
      },
    };
  }

  async function withNews(slot: Slot, ctx: TurnContext, run: () => Promise<Json>): Promise<Json> {
    const { game, over, left } = slot.get();
    if (mediaGame || !game || over || left) return run();
    const { now, ...recent } = await newsLive(config().url, slot, ctx.abortSignal);
    if (recent.error && !slot.get().over && recent.error !== "sent-away") return recent;
    const result = await run();
    if (recent.error) return result;
    return { ...recent, ...result, since: [...(recent.since as unknown[]), ...((result.since ?? []) as unknown[])] };
  }

  return {
    start: (ctx: TurnContext, called?: string) =>
      play(ctx, (slot) => config().live
        ? enter(config().url, slot, ctx.abortSignal)
        : mediaGame ? mediaGame.startGame(config().url, slot, ctx.session.turn.sequence, steered(ctx), called)
        : withNews(slot, ctx, () => begin(config().url, slot, ctx.session.turn.sequence, steered(ctx), called, undefined, ctx.abortSignal)), true),
    invite: async (ctx: TurnContext, called?: string, invites: Invites = {}, friend?: string): Promise<Json> =>
      config().live ? noneToInviteTo(invites) : play(ctx, (slot, seat) => withNews(slot, ctx, () => inviteIn(slot, seat, called, invites, friend, ctx.abortSignal))),
    join: async (ctx: TurnContext, given: string, called?: string): Promise<Json> =>
      config().live ? NONE_TO_JOIN : play(ctx, (slot, seat) => withNews(slot, ctx, () => joinIn(slot, seat, ctx, given, called)), true),
    act: (wishes: Wish[], ctx: TurnContext) =>
      play(ctx, (slot) => mediaGame && !config().live
        ? mediaGame.act(config().url, slot, wishes, ctx.abortSignal, opensIn(slot, ctx))
        : actLive(config().url, slot, wishes, ctx.abortSignal)),
    call: (tool: string, args: Json, ctx: TurnContext) =>
      play(ctx, (slot) => (mediaGame?.ask ?? ask)(config().url, slot, tool, args, ctx.abortSignal)),
    news: (ctx: TurnContext) => play(ctx, (slot) => mediaGame && !config().live ? Promise.resolve({}) : newsLive(config().url, slot, ctx.abortSignal)),
    away: (ctx: TurnContext, choice: Choice): Promise<Json> => inOrder(ctx.session.id, async () => {
      const { live, away, url } = config();
      if (live && away && (choice.action === "stop" || !steered(ctx))) {
        const { thread } = await load(ctx);
        if (thread.game) return away.choose(url, thread.game.token, { player: playerOf(ctx.session.auth.current), session: ctx.session.id }, choice);
      }
      return { error: "news-unavailable" };
    }).catch(() => ({ error: "news-unavailable" })),
    media: (ctx: TurnContext, wish: MediaWish) => play(ctx, (slot) => mediaIn(slot, ctx, wish)),
    photos: (ctx: TurnContext, wish: FilesWish) => play(ctx, (slot) => photosIn(slot, ctx, wish)),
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
