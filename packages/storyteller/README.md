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
- `group`: `true` when several people share the conversation and its game.
- `who`: `"sure"` when the app vouches for who wrote each message, `"unsure"` when it can't.

A channel with no card gets this texting card. If the world gives rules for storytellers when the package connects, the model gets them word for word.

In each channel file, set `turnPolicy: "queue"`. Then a message waits for the one before it, and messages sent together get one reply.

Turn off eve's own tools with `defaultTools: false` in `agent/agent.ts`. A player has no use for them.

Copy the template's [`lib/loop.ts`](https://github.com/clockgrove/storyteller/tree/main/template/lib/loop.ts) too, and mount it as `experimental: { harness: loop }`. It holds back every reply until a tool has answered, so the model can't make up what the player hears or sees. It also hands over to a second model when the first is slow.

## What it does

- Each conversation has its own game. The game goes on when the player comes back.
- The model reads the world's answers, in names and never ids, and tells them at the length and in the form the channel's card asks for.
- Several requests in one message are done in order, up to the first refusal. "Go back to the hut" follows the way the player came. It uses the narrator voice the world asks for.
- People in the world are quoted exactly.
- "Start over" asks the player first. A new game begins only if their next message says yes.
- If the world can't be reached, the player is told so.
- If the result of an action is lost, the storyteller looks at the world before it acts again.
- Recaps, reasons and hints appear when the world offers them.

The world gives each game a secret token. The package keeps the token in the conversation's saved state and adds it to each call. The model never sees it, and it never appears in replies, events or logs. Your workflow store does hold it, so protect that store.

## Cost

The package itself is free. Every message calls a model, and the owner of the agent pays for it.

## License

[MIT](LICENSE)
