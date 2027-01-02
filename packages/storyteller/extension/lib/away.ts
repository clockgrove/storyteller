/** A live guest's address for news. The world owns the agreement and the unread account. */
import { createHmac } from "node:crypto";
import { z } from "zod";
import { EVENTS_SUBSCRIBE_METHOD, verifyWebhookRequest } from "@modelcontextprotocol/client/ext/events";

import type { Store } from "./invitation.ts";
import { readNews } from "./live-view.ts";
import type { Player } from "./player.ts";
import { list } from "./view.ts";
import { seal, unseal } from "./seal.ts";
import { callGuest, once, type Json } from "./world.ts";

export interface Destination {
  player: Player;
  session: string;
}

interface Address extends Destination {
  route: string;
  token: string;
  subscription: string;
  receipts: string[];
  pending: Record<string, string | { words: string; withoutTurns: string }>;
}

export interface NewsApp {
  /** World MCP URL and the app's listed HTTPS callback. */
  url: string;
  callback: string;
  secret: string;
  store: Store;
  /** Serialize the whole operation for this key, across all app workers. */
  exclusive<T>(key: string, run: () => Promise<T>): Promise<T>;
  /** Send privately, using key for idempotency. Keep route with the provider's message id for feedback. */
  post(to: Destination, words: string, key: string, route: string): Promise<void>;
}

export type Choice = { action: "show" | "start" | "stop"; kinds?: string[] | undefined };

const unavailable = { error: "news-unavailable" };
/** Clockgrove allows at most 256 signals in a guest's agreement. */
const MAX_SIGNALS = 256;
const accepted = () => new Response(null, { status: 204 });
const retry = () => new Response(null, { status: 503 });

function account(value: Json, turns: boolean) {
  const { missed, news } = readNews(value);
  const items = list(value.items);
  const lines = news.map((item) => {
    if ("what" in item) return item.what;
    if ("does" in item) return item.who && item.does ? `${item.who} ${item.does}` : item.does;
    if (!item.who || !item.words) return item.words;
    return `${item.who} ${item.toThemAlone ? "whispered" : "said"}: ${item.words}`;
  });
  // A friend signal can bring back turn reminders in the same unread account.
  // Decode before filtering so perceived copies cannot reappear as missed news.
  const join = (parts: string[]) => [...missed, ...parts].filter(Boolean).join("\n");
  const other = lines.filter((_, i) => items[i]?.category !== "turn");
  const withoutTurns = join(other);
  return turns && other.length !== lines.length ? { words: join(lines), withoutTurns } : withoutTurns;
}

export function awayNews(app: NewsApp) {
  if (app.secret.length < 16 || new URL(app.callback).protocol !== "https:") throw new Error("News needs a secret and an HTTPS callback.");
  const digest = (purpose: string, value: string) => createHmac("sha256", app.secret).update(purpose).update("\0").update(value);
  const signing = (route: string) => "whsec_" + digest("news signing", route).digest("base64");
  const key = (route: string) => "storyteller:news:" + route;
  const save = (address: Address) => app.store.set(key(address.route), seal(JSON.stringify(address), app.secret));
  async function load(route: string): Promise<Address | null> {
    const raw = await app.store.get(key(route));
    if (!raw) return null;
    const text = unseal(raw, app.secret);
    const address: Address | null = text ? JSON.parse(text) : null;
    if (address?.route !== route) throw new Error("Unreadable news address");
    return address;
  }

  async function agreement(token: string, change: Json = {}): Promise<Json> {
    const result = await callGuest(app.url, "news", { token, ...change });
    if (!result.reached || typeof result.value.on !== "boolean") return unavailable;
    const { on, kinds, offered } = result.value;
    return { on, kinds, offered };
  }

  async function choose(url: string, token: string, to: Destination, choice: Choice): Promise<Json> {
    if (url !== app.url || to.player.sure !== "checked") return unavailable;
    const route = digest("news route", JSON.stringify([url, token, to.player.channel, to.player.sender, to.session])).digest("base64url");
    return app.exclusive(key(route), async () => {
      if (choice.action === "stop") return agreement(token, { on: false });
      if (choice.action === "show") return agreement(token);
      const callback = new URL(app.callback);
      callback.searchParams.set("route", route);
      const old = await load(route);
      const subscription = old?.subscription ?? await subscribeNews(url, token, callback.href, signing(route));
      if (!subscription) return unavailable;
      await save({ ...to, route, token, subscription, receipts: old?.receipts ?? [], pending: old?.pending ?? {} });
      return agreement(token, { on: true, ...(choice.kinds && { kinds: choice.kinds }) });
    });
  }

  /** Called only by the app's authenticated provider event handler. */
  async function feedback(route: string, event: "unsubscribe" | "bounce" | "complaint"): Promise<boolean> {
    if (!["unsubscribe", "bounce", "complaint"].includes(event)) return false;
    return app.exclusive(key(route), async () => {
      const address = await load(route);
      return !!address && (await agreement(address.token, { on: false })).on === false;
    });
  }

  async function receive(request: Request): Promise<Response> {
    const route = new URL(request.url).searchParams.get("route");
    if (!route || !/^[\w-]{43}$/.test(route)) return new Response(null, { status: 400 });
    const secret = signing(route);
    const checked = await verifyWebhookRequest(request, { pending: () => [secret], forSubscription: () => [secret] });
    if (checked.kind === "rejected" || checked.kind === "verification") return checked.response;
    if (checked.kind !== "event" || checked.event.name !== "visitor.news") return accepted();
    const { eventId, data } = checked.event;
    return app.exclusive(key(route), async () => {
      const address = await load(route);
      if (!address || address.subscription !== checked.subscriptionId || data.handle !== address.subscription) return accepted();
      if (address.receipts.includes(eventId)) return accepted();
      const { player, session, token } = address;
      const allowed = await agreement(token);
      if (typeof allowed.on !== "boolean") return retry();
      const id = digest("news message", JSON.stringify([route, eventId])).digest("base64url");
      if (allowed.on) {
        const turns = Array.isArray(allowed.kinds) && allowed.kinds.includes("turn");
        let pending = address.pending[id];
        if (!pending) {
          const look = await callGuest(app.url, "play_look", { token });
          if (!look.reached || look.value.error || look.value.ok === false) return retry();
          pending = account(look.value, turns);
          if (pending) {
            address.pending[id] = pending;
            await save(address);
          }
        }
        const words = typeof pending === "string" ? pending : turns ? pending.words : pending.withoutTurns;
        if (words) await app.post({ player, session }, words, id, route);
      }
      delete address.pending[id];
      address.receipts = [...address.receipts.slice(1 - MAX_SIGNALS), eventId];
      await save(address);
      return accepted();
    }).catch(retry);
  }

  return { choose, receive, feedback };
}

/** The world keeps this address for the life of the game. No client refresh or polling loop. */
async function subscribeNews(url: string, token: string, address: string, secret: string): Promise<string | undefined> {
  const reply = await once(url, (client, timeout) => client.request({
    method: EVENTS_SUBSCRIBE_METHOD,
    params: { name: "visitor.news", arguments: { token }, delivery: { mode: "webhook", url: address, secret } },
  }, z.object({ id: z.string().min(1) }), timeout), EVENTS_SUBSCRIBE_METHOD);
  return "answer" in reply ? reply.answer.id : undefined;
}
