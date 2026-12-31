/**
 * Where each person's games and spending are kept beyond one chat. There is none at first: a game stays in
 * its chat's saved state, and that is all play in the browser needs. To keep games in your own store, return
 * one here and set STORYTELLER_SECRET (16 characters or more), which seals the game tokens kept in it.
 * Any async key-value store of strings works, such as Redis:
 *
 *   const redis = new Redis(process.env.REDIS_URL!);
 *   return { get: (key) => redis.get(key), set: (key, value) => redis.set(key, value) };
 */
export interface Store {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string): Promise<unknown>;
}

export function ownersStore(): Store | undefined {
  return undefined;
}
