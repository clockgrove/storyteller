<img src="https://media.githubusercontent.com/media/clockgrove/storyteller/main/assets/icon.png" width="120" height="120" alt="A fox reading a book, with a leaf for a bookmark">

# Storyteller

[![npm](https://img.shields.io/npm/v/@clockgrove/storyteller)](https://www.npmjs.com/package/@clockgrove/storyteller)
[![Downloads](https://img.shields.io/npm/dm/@clockgrove/storyteller)](https://www.npmjs.com/package/@clockgrove/storyteller)
[![CI](https://github.com/clockgrove/storyteller/actions/workflows/ci.yml/badge.svg)](https://github.com/clockgrove/storyteller/actions/workflows/ci.yml)
[![Node](https://img.shields.io/node/v/@clockgrove/storyteller)](https://www.npmjs.com/package/@clockgrove/storyteller)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/clockgrove/storyteller/blob/main/LICENSE)

**Storyteller turns your chat messages into moves in a Clockgrove world and tells you what happens.**

> **Player** — Go north.
>
> **Storyteller** — You’re alone in the chart gallery. A brass rail keeps the sea breeze from lifting the old charts. You can go up or head south to the hall.

From a [recorded lighthouse game](https://github.com/clockgrove/storyteller/blob/main/docs/lighthouse.json).

When you arrive, you hear where you are, what you’re there to do and who can tell you more. If there’s no goal, you get a starting point instead. The storyteller names what’s in reach without spoiling puzzles, then introduces itself as your AI narrator and explains in one sentence how to play.

## Quick start

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fclockgrove%2Fstoryteller%2Ftree%2Fdeploy%2Ftemplate&project-name=storyteller&repository-name=storyteller&env=ACCESS_CODE,STORYTELLER_SECRET&envDescription=Choose%20an%20access%20code%20%288%2B%20characters%29%20to%20share%20with%20players%20and%20a%20separate%20random%20secret%20%2816%2B%20characters%29%20to%20keep%20private.)

Sign in to Vercel. Choose an access code of at least 8 characters. For pictures and sound, set `STORYTELLER_SECRET` to a separate random value of at least 16 characters. Keep it private and stable. Click **Deploy**.
Open the site, enter the code and press **Start playing**. Try “grab the lantern and go outside”.

The app opens the cave, a short mystery. You can [choose another world](template/GUIDE.md#point-it-at-your-own-world).
Vercel supplies the storage and bills you for [model use and hosting](template/GUIDE.md#what-it-costs-and-who-pays).

### Already have an eve agent?

With [`@clockgrove/storyteller`](packages/storyteller/README.md#use-it) installed, add `agent/extensions/world.ts`.

```ts
import world from "@clockgrove/storyteller";

export default world({ url: "https://cave.clockgrove.dev/mcp" });
```

[Connect the turn loop](packages/storyteller/GUIDE.md#turns-and-replies) so the world answers before Storyteller speaks.

## What you can do

- Try several moves at once. Storyteller stops at the first one the world refuses.
- Invite a friend into your private game. Each of you hears what your character saw and heard.
- Join a live town. Ask “what did I miss?” when you come back.
- Play in a browser, in Slack or by text. In worlds with sound, text “let me hear this place”.

## Requirements

- **Browser game** — A Vercel account with AI Gateway credit. The template uses Node.js 26.x.
- **Existing agent** — [eve](https://eve.dev/docs) 1.29.0 and Node.js 24 or later.
- **World** — [Clockgrove](https://github.com/clockgrove/clockgrove) 0.634.0 or later with guest play enabled.

## Documentation

- [Manage access](template/GUIDE.md#who-can-play), [play with friends](template/GUIDE.md#play-with-friends) or [join a town](template/GUIDE.md#enter-a-live-world)
- [Set up iMessage](template/GUIDE.md#add-imessage), [pictures and sound](template/GUIDE.md#pictures-sound-and-files) or [Slack](template/GUIDE.md#add-slack)
- [Configure the eve extension](packages/storyteller/GUIDE.md)
- [Run the app locally](template/GUIDE.md#run-it-on-your-computer) or [develop and test Storyteller](docs/development.md)

## Agent skills

[Install the three skills](docs/skills.md) to deploy the app, extend an eve agent or find out why a reply never arrived.

## Status

Storyteller is pre-1.0. [Issues are welcome](CONTRIBUTING.md). Worlds with only the older tools are unsupported.

## License

[MIT](LICENSE)
