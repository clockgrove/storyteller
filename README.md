# Storyteller

Let people play a [Clockgrove](https://github.com/clockgrove/clockgrove) world by chatting with it.

Clockgrove runs worlds: places with people, things and rules that remember what happened. A player writes plain words, such as "grab the lantern and go outside". The storyteller passes the action to the world, and tells the player what the world answered.

There are two pieces here:

- [`template`](template): an app you can deploy to Vercel and play in a browser. **Start here.**
- [`packages/storyteller`](packages/storyteller): the part that plays the world, for people who already have an [eve](https://eve.dev/docs) agent. eve is Vercel's framework for chat agents.

Use a world running **Clockgrove 0.325.0 or later** with guest play enabled. The first message starts a private living world. Ask to bring a friend and forward the invitation yourself. Your friend sends it to the same storyteller in their own chat. Each reply begins with what you personally saw and heard since your last message.

Try “go north and wait”, “take that back”, “what did I miss?”, “why did that happen?”, “give me a hint” or “how does the game stand?”. If someone asks to undo something that affects you, answer yes or no. Say “leave” and later “come back” to return as yourself. To start over, ask and then confirm in your next message.

Towns use the same guest play tools. Everyone joins the town directly. Pictures and sounds are described in words, and players cannot send files. Worlds offering only the older tools are unsupported.

## Work on this repository

You need Node.js 26 and pnpm 12.

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` calls no model and costs nothing.

`pnpm eval` plays the whole cave with a real model and costs about five cents. It needs an AI Gateway credential in `template/.env.local`, which `npx eve link` puts there. Set `WORLD_URL` to play a world on your machine.

## License

[MIT](LICENSE)
