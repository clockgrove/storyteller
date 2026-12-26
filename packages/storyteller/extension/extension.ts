import { defineExtension } from "eve/extension";
import { z } from "zod";

import type { awayNews } from "./lib/away.ts";
import { cardSchema } from "./lib/card.ts";
import { WHO_GETS_IN } from "./lib/door.ts";
import type { Store } from "./lib/invitation.ts";

const isStore = (value: unknown): value is Store =>
  typeof value === "object" && value !== null && typeof (value as Store).get === "function" && typeof (value as Store).set === "function";

export default defineExtension({
  config: z
    .object({
      /** The world's MCP address, such as https://cave.clockgrove.dev/mcp. */
      url: z.url(),
      /**
       * Each channel's card, keyed by its file name in `agent/channels/`, such as `eve` for `eve.ts`.
       * A channel with no card gets the texting card.
       */
      cards: z.record(z.string(), cardSchema).optional(),
      /**
       * Where each person's games are kept, such as Redis or a database table. Without one, a game stays in
       * the conversation's saved state, which is all solo play in the browser needs.
       */
      store: z.custom<Store>(isStore, "A store has async get(key) and set(key, value).").optional(),
      /**
       * Lets people into the world's shared, live place as guests, instead of starting private games. The
       * world must let guests in (`sharedGuests`).
       */
      live: z.boolean().optional(),
      away: z.custom<ReturnType<typeof awayNews>>((value) => typeof (value as { choose?: unknown })?.choose === "function").optional(),
      /** Seals game tokens in the store and hides who the players are. Needed with a store: 16 characters or more. */
      secret: z.string().min(16).optional(),
      /** The address of the world's media desk, for pictures and sound on each channel whose card has `media`. Needs the secret. */
      desk: z.url().optional(),
      /** Who the owner lets in, as the channels' door has it, so a player hears it when they invite a friend. */
      door: z.enum(WHO_GETS_IN).optional(),
    })
    .refine((config) => !config.desk || config.secret, { message: "A media desk needs a secret, so the world's pass for it is never kept in the clear.", path: ["secret"] })
    .refine((config) => !config.store || config.secret, { message: "A store needs a secret, so tokens are never kept in the clear.", path: ["secret"] }),
});
