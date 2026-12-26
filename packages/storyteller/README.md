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
- `media`: set it when the channel sends pictures or voice messages: see [Pictures and sound](#pictures-and-sound). `{ pictures: true, sound: true }` says which.
- `files`: set it to `true` when the channel passes on players' photos and voice memos: see [Players' photos and voice memos](#players-photos-and-voice-memos).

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

### Pictures and sound

A world can have a media desk, a service of its own that draws, paints and plays what a player perceives. To send that into the thread, give the extension the desk's address and a secret, and set `media` on the card of each channel that can show it:

```ts
export default world({ url: "https://cave.clockgrove.dev/mcp", cards: { phone }, desk: process.env.MEDIA_DESK_URL, secret: process.env.STORYTELLER_SECRET });
```

The channel does the sending. Each tool's output may hold a sealed ticket for what goes with the reply. Keep the last one of the turn, and hand it to `deliver` with the reply:

```ts
import { deliver, ticketIn } from "@clockgrove/storyteller/media";

// In call.settled:
const ticket = ticketIn(event.data.output);

// In content.completed, for the reply:
await deliver({ text, ticket, secret: process.env.STORYTELLER_SECRET }, {
  post: (text, picture) => app.send(text, picture && { file: picture.bytes, name: picture.name, alt: picture.alt }),
  voice: (clip) => app.sendVoice(clip.bytes, clip.type),
  react: () => app.react("👍"),
}, waitUntil);
```

- `post` sends one message: words, a picture (`bytes`, `type`, `name`), or both. Pass on `alt` wherever the app takes alt text.
- `voice` sends a voice message, and `react` reacts to the player's message. Leave out what the app can't do.
- The last argument gets the work that goes on after the words, a painting or a clip. It must keep the process going for up to three minutes, as `waitUntil` from `@vercel/functions` does.

The template's [`lib/media.ts`](https://github.com/clockgrove/storyteller/tree/main/template/lib/media.ts) wires this into a channel's events, and [`lib/linq.ts`](https://github.com/clockgrove/storyteller/tree/main/template/lib/linq.ts) does the sending for iMessage. If your package manager keeps packages apart, as pnpm does, add `@resvg/resvg-wasm` and `dejavu-fonts-ttf` to the agent's own dependencies, at this package's versions. They turn the desk's SVG into a PNG.

- After a move, the picture comes with the words. After a look or a return, the words come first and a painting follows. A move that changes nothing to see gets the reaction. One message gets one picture at most.
- A ten-second clip of the place comes on a return, 30 minutes or more after the last message, or when the player asks. With sound turned on, each message brings a clip of its last action too.
- The `pictures_and_sound` tool turns either off or on for one player, in their own words. The choice stays for their next games in the thread.
- The model never sees or hears any of it, and is told so. Its words tell everything.
- When the desk, the world or the app fails, the words go out alone.

For private games, run Clockgrove 0.276.0 or later and allow the kinds of media you want in both `allowedMedia` and `guestMedia` in the world's [visitor policy](https://github.com/clockgrove/clockgrove/blob/main/packages/world-pack-sdk/docs/visitors.md). The storyteller uses the player's game token to ask for a media pass and keeps it sealed. You can leave `sharedGuests` unset. If the world gives no pass, the words still come.

### Players' photos and voice memos

A player can text a photo or a voice memo and leave it in the world for others to find. The world has its media desk check each one first. The storyteller's model never gets the file or its address, and `deliver` deletes the copy at the messaging service once the desk has it.

Set `files: true` on the card, give the extension a `secret`, and do three things in the channel:

```ts
import { deliver, FILES_ATTRIBUTE, kindOf, noticeIn, sealFiles, takesFiles, ticketIn } from "@clockgrove/storyteller/media";

// In onMessage, once the player is let in: take the files off the message, and send their references along sealed.
// `kindOf` gives "photo", "sound", or null for a file the desk doesn't check.
// `takesFiles` gives undefined when the world can't be asked. Send them along then too: the reply says what became of them.
if ((await takesFiles(worldUrl)) !== false) {
  const files = attachments.map(({ id, type, size }) => ({ ref: id, kind: kindOf(type), size }));
  auth.attributes[FILES_ATTRIBUTE] = sealFiles(files, secret);
}

// In call.settled, next to the ticket: post who will see the file, as a message of its own.
const notice = noticeIn(event.data.output);
if (notice) await app.send(notice);

// Among the hands given to deliver:
files: {
  open: (ref) => app.download(ref),
  forget: (ref) => app.delete(ref),
},
```

- Keep the files themselves off the message, or eve hands them to the model. Put a few words in it that say one came, so the message isn't empty.
- Before the first file, the player reads the world's own notice of who will see it and what checks it. Only a yes in their next message sends it on. They are asked again if the notice changes.
- `deliver` passes each file on after the reply, then posts whether it passed, or the world's reason why not. The last argument keeps the process going for it, as with a painting.
- A file that passed is left with `act`, where the player says. The `photos_and_recordings` tool takes their yes or no, and deletes what they brought.
- With `media` on the card, a photo that someone finds comes as a picture with the reply, and a recording as a voice message. Anywhere else its words tell what it holds. This needs no `desk`, since the world opens the file.
- A world that takes no files has the player told so, and nothing is fetched. A live world takes none.

The world must run Clockgrove 0.244 or later, and take photos or recordings from its players. The template's [`lib/files.ts`](https://github.com/clockgrove/storyteller/tree/main/template/lib/files.ts) does the first step, and its `lib/media.ts` and `lib/linq.ts` the others.

## What it does

- Each person in a conversation has their own game, or shares one with friends they invite. The player is the channel and the sender that channel checked, as eve recorded them for the message, with how sure the channel is. The model can't name a player: no tool takes one. The game goes on when the player comes back.
- The model reads the world's answers, in names and never ids, and tells them at the length and in the form the channel's card asks for.
- Several requests in one message are done in order, up to the first refusal. "Go back to the hut" follows the way the player came. It uses the narrator voice the world asks for.
- People in the world are quoted exactly.
- "Start over" asks the player first. A new game begins only if their own next message says yes. Someone else's "yes" counts for nothing, and neither does one in a turn that someone else's message joined.
- In a shared game, every answer starts with what the others did that this player perceived since the last one, from the world's own feed for that player. Nothing one player perceived reaches another's thread.
- A friend who joins is told that an AI runs the world, who else is in the game and what the others will see of them. With a store, everyone in the game is named. Without one, the invitation carries the names its sender's chat knows: the sender, everyone they have met in the game, and friends invited before who may have joined.
- The storyteller never writes to someone who hasn't written first. No tool takes a recipient.
- If the world can't be reached, the player is told so.
- If the result of an action is lost, the storyteller looks at the world before it acts again.
- Recaps, reasons and hints appear when the world offers them.

The world gives each game a secret token. The package keeps the token in your store, sealed with AES-256-GCM, or without a store in the conversation's saved state, and adds it to each call. The model never sees the token, the game's id or a phone number, and they never appear in replies or logs. Without a store your workflow store does hold the token, so protect that store. The store keeps the world's invitations sealed too, and the names people go by in a shared game. Players are saved under a keyed hash, never their sender id, which can be a phone number.

## Live worlds

A live world is a shared place that runs on its own clock, where people meet, talk and act in the moment. With `live: true` each player joins it as a guest, over the same `/mcp` address:

```ts
export default world({ url: "https://town.example/mcp", live: true });
```

The world must run Clockgrove 0.210 or later and let guests into its shared space: `sharedGuests: true` in its [visitor policy](https://github.com/clockgrove/clockgrove/blob/main/packages/world-pack-sdk/docs/visitors.md).

- Each reply first tells what happened since the player's last message, as past. Then the player's words are acted on in the place as it is now. If the person they answer has left, nothing is said to an empty place, and the player hears that.
- Unless you set up [away news](#away-news) and the player asks for it, the storyteller writes only when the player does. It sends the world nothing on its own while a player is quiet, and it has no timeout of its own. The world decides whether a quiet guest stays, moves or has to go, and the storyteller passes that on. A guest the world took out is told so, nothing they wrote is done, and they go back in only when they ask to.
- A player who comes back gets a short catch-up, at most 12 things, taken only from what the world says they perceived. When there is more, whispers to them are kept first, then what others said, then other news.
- Players can go, speak to everyone or to one person, whisper, talk with those who live there, make a gesture, wait, or try something in their own words. Building, farming, trading, pictures and sound are not offered yet.
- There are no invitations: everyone is in the one place, and a friend comes in by writing to the storyteller. `door` still decides who gets an answer. With `"invited"`, only the people in `listed` and friends let in earlier do.
- There is nothing to start over, and recaps, reasons and hints belong to private games.
- An answer that was lost is asked for once more under the same key, so the world doesn't do it twice.

Without `live`, the package starts private games as before. The two are kept apart, so changing the setting loses neither.
### Away news

For live guests on Clockgrove 0.252.0 with news enabled, list the app's HTTPS origin with the world operator. Give the channel a private way to post to the verified sender. Use the same setup in the agent and its HTTP handler.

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


## Cost

The package itself is free. Every message calls a model, and the owner of the agent pays for it.

## License

[MIT](LICENSE)
