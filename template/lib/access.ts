import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/** The chat is private: a player gets in with the ACCESS_CODE the owner chose. */
export const COOKIE = "storyteller_player";
export const SHORTEST_CODE = 8;

export type Access = "in" | "ask" | "not-set-up";

const code = () => {
  const value = process.env.ACCESS_CODE?.trim() ?? "";
  return value.length >= SHORTEST_CODE ? value : null;
};

const sign = (key: string, text: string) => createHmac("sha256", key).update(text).digest("base64url");
const same = (a: string, b: string) => {
  // Compare fixed-length digests, so neither length nor content shows in the timing.
  return timingSafeEqual(Buffer.from(sign("compare", a)), Buffer.from(sign("compare", b)));
};

/** A cookie value for a new player, or null if the code is wrong or none is set. */
export function admit(entered: string): string | null {
  const key = code();
  if (!key || !same(entered.trim(), key)) return null;
  const player = randomUUID();
  return `${player}.${sign(key, player)}`;
}

/** The player a Cookie header belongs to. Changing ACCESS_CODE signs everyone out. */
export function playerFrom(cookieHeader: string | null): string | null {
  const key = code();
  const value = cookieHeader?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [player, signature, extra] = value?.split(".") ?? [];
  if (!key || !player || !signature || extra !== undefined) return null;
  return same(signature, sign(key, player)) ? player : null;
}

export function access(cookieHeader: string | null): Access {
  if (process.env.NODE_ENV === "development") return "in";
  if (!code()) return "not-set-up";
  return playerFrom(cookieHeader) ? "in" : "ask";
}
