# @clockgrove/storyteller

Adds a [Clockgrove](https://github.com/clockgrove/clockgrove) world to an [eve](https://eve.dev/docs) agent, so people can play it by chat.

Clockgrove runs worlds: places with people, things and rules that remember what happened. eve is Vercel's framework for chat agents. If you have neither yet, deploy the [template](https://github.com/clockgrove/storyteller/tree/main/template) instead. It uses this package and needs no code.

## Use it

```sh
npm install @clockgrove/storyteller
```

Create `agent/extensions/world.ts`:

```ts
import world from "@clockgrove/storyteller";

export default world({ url: "https://cave.clockgrove.dev/mcp" });
```

`url` is the world's address, and it ends in `/mcp`. The world must run Clockgrove 0.111 or later and let guests start a private game.

`cards` says what each channel can do, so the storyteller suits its words and its pace to the app. Export a card from each channel file, and pass it under the file's name:

```ts
import world from "@clockgrove/storyteller";

import { card as eve } from "../channels/eve.ts";

export default world({ url: "https://cave.clockgrove.dev/mcp", cards: { eve } });
```

```ts
// In agent/channels/eve.ts
export const card = {
  write: {
    length: "After the first reply, at most 3 short sentences, about 300 characters.",
    first: "Three short parts with a blank line between them, about 450 characters in all.",
    format: "Plain text for a phone. No headings, lists or markdown.",
  },
  pace: "Quick and casual, like texting. Each message wants a reply soon.",
  turn: "One message is one turn. Messages sent together are one turn, and get one reply.",
  shows: "Text only.",
  group: false,
  who: "sure" as const,
};
```

- `write`: how long a reply is (`length`), how long the first one is (`first`), and what a reply looks like (`format`).
- `pace`: how often messages come, and how soon a reply is wanted.
- `turn`: what makes one turn, such as one message, or a message that holds several moves.
- `shows`: what the app can show besides words.
- `group`: `true` when several people share the conversation.
- `who`: `"sure"` when the app vouches for who wrote each message, `"unsure"` when it can't.
- `invites`: set it when the channel posts invitations: see [Friends in one game](#friends-in-one-game). `to` is where a friend writes, such as the phone number. `door: true` says the channel asks `door` who gets in.

A channel with no card gets this texting card. If the world gives rules for storytellers when the package connects, the model gets them word for word.

To keep each person's games in your own store instead of the conversation's saved state, add `store` and `secret`:

```ts
export default world({
  url: "https://cave.clockgrove.dev/mcp",
  // Any async key-value store of strings, such as Redis.
  store: { get: (key) => redis.get(key), set: (key, value) => redis.set(key, value) },
  // 16 characters or more. It seals each game's token in the store.
  secret: process.env.STORYTELLER_SECRET,
});
```

A store without a secret is refused. Solo play in the browser needs neither.

### Friends in one game

A player asks in their own words to bring a friend. The `invite` tool makes an invitation, and the channel posts it as a message of its own for the player to forward. The friend sends it to the same storyteller, and the `join` tool puts them in the same game, each in their own thread. The world must offer `invite`, `join_game` and `wait_for_perceptions`, and allow more than one visitor.

To post it, handle `call.settled` in the channel, and set `invites` on its card. The message is the `forward` text in the `invite` tool's output. The model never sees it. The template's [`lib/invite.ts`](https://github.com/clockgrove/storyteller/tree/main/template/lib/invite.ts) does this. On a channel whose card has no `invites`, the storyteller says it can't invite from there.

To decide who gets in, ask `door` in the channel's `onMessage`, before eve starts a turn:

```ts
import { door } from "@clockgrove/storyteller/door";

const answer = await door(
  { who: "invited", listed: ["+15551234567"], store, secret },
  { sender: auth, name: phoneNumber, text },
);
if (answer !== "in") return null;
```

- `who`: `"listed"` for only the people in `listed`, `"invited"` for those and anyone holding a good invitation, or `"anyone"`. `"invited"` needs the same `store` and `secret` as the extension.
- The answer is `"in"`, `"out"`, or `"spent"` for an invitation that is used or out of date.

Pass the same setting to the extension as `door`, and set `door: true` in the `invites` of each card whose channel asks it. A player who invites someone there hears when the owner must list them first.

In each channel file, set `turnPolicy: "queue"`. Then a message waits for the one before it, and messages sent together get one reply.

Turn off eve's own tools with `defaultTools: false` in `agent/agent.ts`. A player has no use for them.

Copy the template's [`lib/loop.ts`](https://github.com/clockgrove/storyteller/tree/main/template/lib/loop.ts) too, and mount it as `experimental: { harness: loop }`. It holds back every reply until a tool has answered, so the model can't make up what the player hears or sees. It also hands over to a second model when the first is slow.

## What it does

- Each person in a conversation has their own game, or shares one with friends they invite. The player is the channel and the sender that channel checked, as eve recorded them for the message, with how sure the channel is. The model can't name a player: no tool takes one. The game goes on when the player comes back.
- The model reads the world's answers, in names and never ids, and tells them at the length and in the form the channel's card asks for.
- Several requests in one message are done in order, up to the first refusal. "Go back to the hut" follows the way the player came. It uses the narrator voice the world asks for.
- People in the world are quoted exactly.
- "Start over" asks the player first. A new game begins only if their own next message says yes. Someone else's "yes" counts for nothing, and neither does one in a turn that someone else's message joined.
- In a shared game, every answer starts with what the others did that this player perceived since the last one, from the world's own feed for that player. Nothing one player perceived reaches another's thread.
- A friend who joins is told that an AI runs the world, who else is in the game and what the others will see of them. Naming everyone needs a store. Without one, they are told that other friends may be there too, and the names of those in the same place.
- The storyteller never writes to someone who hasn't written first. No tool takes a recipient.
- If the world can't be reached, the player is told so.
- If the result of an action is lost, the storyteller looks at the world before it acts again.
- Recaps, reasons and hints appear when the world offers them.

The world gives each game a secret token. The package keeps the token in your store, sealed with AES-256-GCM, or without a store in the conversation's saved state, and adds it to each call. The model never sees the token, the game's id or a phone number, and they never appear in replies or logs. Without a store your workflow store does hold the token, so protect that store. The store keeps the world's invitations sealed too, and the names people go by in a shared game. Players are saved under a keyed hash, never their sender id, which can be a phone number.

## Cost

The package itself is free. Every message calls a model, and the owner of the agent pays for it.

## License

[MIT](LICENSE)
