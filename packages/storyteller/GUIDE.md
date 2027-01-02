# Configure the eve extension

Start with the [package quick start](README.md#use-it).

## Turns and replies

In each channel file, set `turnPolicy: "queue"`. Then a message waits for the one before it, and messages sent together get one reply.

Turn off eve's own tools with `defaultTools: false` in `agent/agent.ts`. A player has no use for them.

Copy the template's [`lib/loop.ts`](https://github.com/clockgrove/storyteller/blob/main/template/lib/loop.ts) along with [spend.ts](../../template/lib/spend.ts) and [store.ts](../../template/lib/store.ts). Import the named `loop` export in `agent/agent.ts` and mount it as `experimental: { harness: loop }`. It holds back every reply until a tool has answered, so the model has a result to describe. It also hands over to a second model when the first is slow.

## Channel cards

To let people into a [live world](#live-worlds) instead, add `live: true`.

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
  privateHelp: true, // Install the private delivery handler below first.
  who: "sure" as const,
};
```

### Deliver crisis help before the reply

The extension seals the world's words. Your channel must deliver them. Set `privateHelp: true` on its card only with a handler in place. This tells the narrator that help has already been given. Without it the extension makes no delivery claim.

For text, handle `call.settled` before posting anything else. Read `output.helpTicket` from the settled call and open it with `helpFor` from `@clockgrove/storyteller/media`:

```ts
const words = helpFor(output.helpTicket, secret, session.auth.current, session.id);
```

Use the extension's same secret (or `undefined` without one). If the result is non-null, await a private send of the unchanged string to that sender. Never log it or post it to a shared thread. The template's [inviteEvents](https://github.com/clockgrove/storyteller/blob/main/template/lib/invite.ts) handles Slack and direct texts. For a browser, keep the ticket with the saved turn, open it on the server for the authenticated player and display the result before the story, including on reload. See [the template chat](https://github.com/clockgrove/storyteller/blob/main/template/app/chat.tsx).

### Card settings

- `write`: how long a reply is (`length`), how long the first one is (`first`), and what a reply looks like (`format`).
- `pace`: how often messages come, and how soon a reply is wanted.
- `turn`: what makes one turn, such as one message, or a message that holds several moves.
- `shows`: what the app can show besides words.
- `group`: `true` when several people share the conversation.
- `who`: `"sure"` when the app vouches for who wrote each message, `"unsure"` when it can't.
- `invites`: set it when the channel posts invitations: see [Friends in one game](#friends-in-one-game). `to` is where a friend writes, such as the phone number. `door: true` says the channel asks `door` who gets in.
- Set `media: { pictures: true, sound: true }` for a channel that sends pictures and voice messages. In `Hands.voice`, make `clip.transcript` available on demand, for example as a text attachment with the memo. Set `files: true` where the channel also screens incoming files and delivers the consent notice.
- Some worlds offer pictures and sound. Others tell the whole story in words. Leave `media` and `files` off the card for words only. To send or receive media, set `secret` from `STORYTELLER_SECRET` (a stable random value of at least 16 characters) and use `deliver` from `@clockgrove/storyteller/media` with the sealed ticket from `ticketIn`. Keep uploads in sealed auth attributes. The [working channel setup](../../template/GUIDE.md#pictures-sound-and-files) uses the same world address for everything.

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

If the secret is missing or shorter than 16 characters, the storyteller warns you and keeps games with the chat. Play continues in words. Solo play in the browser needs neither.

### Friends in one game

A player asks in their own words to bring a friend. The `invite` tool makes an invitation, and the channel posts it as a message of its own for the player to forward. The friend sends it to the same storyteller, and the `join` tool puts them in the same game, each in their own thread. The world must allow invited guests. A new invitation replaces the previous one.

To post it, handle `call.settled` in the channel, and set `invites` on its card. The message is the `forward` text in the `invite` tool's output. The model never sees it. The template's [`lib/invite.ts`](https://github.com/clockgrove/storyteller/blob/main/template/lib/invite.ts) does this. On a channel whose card has no `invites`, the storyteller says it can't invite from there.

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
- `live`: the same as the extension's `live`. A [live world](#live-worlds) has no invitations, so no code lets anyone in.
- The answer is `"in"`, `"out"`, or `"spent"` for an invitation that is used or out of date.

Pass the same setting to the extension as `door`, and set `door: true` in the `invites` of each card whose channel asks it. A player who invites someone there hears when the owner must list them first.

## What it does

- Each person in a conversation has their own game, or shares one with friends they invite. The player is the channel and the sender that channel checked, as eve recorded them for the message, with how sure the channel is. The model can't name a player: no tool takes one. The game goes on when the player comes back.
- The model reads the world's answers, in names and never ids, and tells them at the length and in the form the channel's card asks for.
- The welcome opens with the place, the goal and who can tell you more, drawn from the world’s answer. For a game, the storyteller retells the purpose from `game.about` in `goals` in one or two sentences without adding anything. Without a goal it suggests who or what to start with. It briefly names everything in `here` and each way on unless that would give a puzzle away. Then the storyteller identifies itself as the AI narrator and explains play in one sentence.
- Several requests in one message are done in order, up to the first refusal. "Go back to the hut" follows the way the player came. It uses the narrator voice the world asks for.
- People in the world are quoted exactly.
- "Start over" asks the player first. A new game begins only if their own next message says yes. Someone else's "yes" counts for nothing, and neither does one in a turn that someone else's message joined.
- In a shared game, every answer starts with what the others did that this player perceived since the last one, from the world's own feed for that player. Nothing one player perceived reaches another's thread.
- A friend who joins is told that an AI runs the world, who else is in the game and what the others will see of them. With a store, everyone in the game is named. Without one, the invitation carries the names its sender's chat knows: the sender, everyone they have met in the game, and friends invited before who may have joined.
- The storyteller never writes to someone who hasn't written first. No tool takes a recipient.
- If the world can't be reached, the player is told so.
- If an action’s result is lost, the storyteller looks before acting again. It can follow up on a result the world explicitly marks as pending.
- Recaps, reasons and hints appear when the world offers them.

The world gives each guest a secret token. The package keeps the token in your store, sealed with AES-256-GCM, or without a store in the conversation's saved state, and adds it to each call. The model never sees the token, the game's id or a phone number, and they never appear in replies or logs. Without a store your workflow store does hold the token, so protect that store. The store keeps the world's invitations sealed too, and the names people go by in a shared game. Players are saved under a keyed hash, never their sender id, which can be a phone number.

## When a world call fails

Search the app’s server logs for `World call failed`. On Vercel, open **Logs** in the app’s project. Locally, check the terminal running the server. Each failed attempt writes one line to standard error, even if the next try works.

```text
World call failed tool=play_look elapsedMs=1602 http=503
```

- **Network** — For `ENOTFOUND`, check the host in `WORLD_URL` and its DNS records. For `ECONNREFUSED`, check that the world is running and listening on the right port. For a dropped socket, check the world and proxy logs for restarts or closed connections.
- **HTTP or world status** — For 5xx, check the world’s logs and availability at the same time. For 4xx, check the endpoint, access rules and any world code. For example, `invalid-token` means the world no longer accepts that guest. Unrecognized codes appear as `unknown`. Keep tokens and player messages private.
- **Timeout** — Check the world’s response times and load. The app waits up to 45 seconds per guest call, including a look while the world catches up. Starting a game (`play_start`) gets 60 seconds per call. Connection setup has its own 20-second limit.
- **Aborted** — The app cancelled the call. Check the app logs for an interrupted turn. The app does not retry it.
- **Missing result or protocol error** — For example, `missing=look` means the reply lacked a usable view. Check that the URL points to the intended MCP endpoint and the deployed world supports the tool’s reply format.

After a network failure or a 5xx response, the app immediately repeats `play_look` or a keyed `play_act` or `play_undo` once. The world uses the same key and arguments to return the original result without acting twice. If the app runs out of time waiting for a keyed move, it repeats the move once with the same key and arguments. A timeout reported by the world itself ends the call. A pending answer (using the world’s retry token when supplied), a lost reply and a client timeout share that one repeat. If the result is still unknown, the player must look before acting again. Other calls get a retry only when the connection was refused or the name lookup failed before sending.

## Live worlds

A live world is a shared place that runs on its own clock, where people meet, talk and act in the moment. With `live: true` each player joins it as a guest, over the same `/mcp` address:

```ts
export default world({ url: "https://town.example/mcp", live: true });
```

The world must run Clockgrove 0.751.0 or later and let guests into its shared space: `sharedGuests: true` in its [visitor policy](https://github.com/clockgrove/clockgrove/blob/main/packages/world-pack-sdk/docs/visitors.md).

With the private delivery handler above, the player gets the exact message and contact details privately before the story. The browser keeps them separate from the story after a reload.

- Each reply first tells what happened since the player's last message, as past. Then the player's words are acted on in the place as it is now. If the person they answer has left, nothing is said to an empty place, and the player hears that.
- Unless you set up [away news](#away-news) and the player asks for it, the storyteller writes only when the player does. It sends the world nothing on its own while a player is quiet, and it has no timeout of its own. The world decides whether a quiet guest stays, moves or has to go, and the storyteller passes that on. A guest the world took out is told so, nothing they wrote is done, and they go back in only when they ask to.
- A player who comes back gets a short catch-up, at most 12 things, taken only from what the world says they perceived. When there is more, whispers to them are kept first, then what others said, then other news.
- Players can go, speak to everyone or to one person, whisper, talk with those who live there, make a gesture, wait, or try something in their own words. Building, farming and trading are not offered yet.
- There are no invitations: everyone is in the one place, and a friend comes in by writing to the storyteller. `door` still decides who gets an answer. With `"invited"`, only the people in `listed` and friends let in earlier do.
- A guest cannot restart the town.
- If the result is still unknown, the turn stops. Look again to see what happened.

Without `live`, the package uses `play_start` for a private world. A friend enters with `play_join` and an invitation. The two are kept apart, so changing the setting loses neither.

### Away news

For live guests on Clockgrove 0.751.0 or later with news enabled, list the app's HTTPS origin with the world operator. Give the channel a private way to post to the verified sender. Use the same setup in the agent and its HTTP handler.

```ts
import { awayNews } from "@clockgrove/storyteller/away";

const away = awayNews({
  url, callback: "https://chat.example/news", secret, store,
  exclusive: (key, run) => locks.runExclusively(key, run),
  post: ({ player, session }, words, key, route) =>
    app.sendPrivate(player.channel, player.sender, session, words, { idempotencyKey: key, metadata: { route } }),
});
export default world({ url, live: true, store, secret, away });
```

- Supply a durable store and an exclusive lock per key across workers. The store holds a sealed address per guest thread, recent event ids and any message awaiting delivery. Keep the secret stable. The app must support private delivery to each enabled channel, deduplicate by key and throw if posting fails.
- Mount `request => away.receive(request)` on the callback for POST, with the original query, headers and body. It answers the signed verification challenge and handles signed `visitor.news` events. The event carries no account text. The storyteller checks the world's agreement and posts the new descriptions and speech from `shared_look` together, without a model. Turn reminders are included only when the current agreement includes `turn`, even on a retry. Reading the account consumes it just as a normal look does.
- In the app's verified provider handler, call `await away.feedback(route, event)` with the original message's route and `"unsubscribe"`, `"bounce"` or `"complaint"`. A false result means the world hasn't confirmed the stop. Never take the route from player text.
- The player can ask what's offered, choose kinds of news or ask to stop in their own words. The world owns permission across apps, quiet hours and delivery times. No address is registered until the player asks to start.
