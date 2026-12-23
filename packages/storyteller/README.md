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

`url` is the only setting. It is the world's address, and it ends in `/mcp`. The world must run Clockgrove 0.111 or later and let guests start a private game.

In each channel file, set `turnPolicy: "queue"`. Then a message waits for the one before it, and messages sent together get one reply.

Turn off eve's own tools with `defaultTools: false` in `agent/agent.ts`. A player has no use for them.

Copy the template's [`lib/loop.ts`](https://github.com/clockgrove/storyteller/tree/main/template/lib/loop.ts) too, and mount it as `experimental: { harness: loop }`. It holds back every reply until a tool has answered, so the model can't make up what the player hears or sees. It also hands over to a second model when the first is slow.

## What it does

- Each conversation has its own game. The game goes on when the player comes back.
- The model reads the world's answers, in names and never ids, and puts them in a few short sentences.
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
