# Storyteller

Let people play a [Clockgrove](https://github.com/clockgrove/clockgrove) world by chatting with it.

Clockgrove runs worlds: places with people, things and rules that remember what happened. A player writes plain words, such as "grab the lantern and go outside". The storyteller passes the action to the world, and tells the player what the world answered.

There are two pieces here:

- [`template`](template): an app you can deploy to Vercel and play in a browser. **Start here.**
- [`packages/storyteller`](packages/storyteller): the part that plays the world, for people who already have an [eve](https://eve.dev/docs) agent. eve is Vercel's framework for chat agents.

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
