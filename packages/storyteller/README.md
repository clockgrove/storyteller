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

## Compatibility

Use **eve 1.29.0** with **Node.js 24 or later** and a world running **Clockgrove 0.634.0 or later**. The template uses Node.js 26.x. If your agent uses another version of eve, switch to 1.29.0 before installing Storyteller.

No agent yet? [Deploy the browser app](https://github.com/clockgrove/storyteller/blob/main/README.md#quick-start).

## Use it

Run `npm install @clockgrove/storyteller` and create `agent/extensions/world.ts`.

```ts
import world from "@clockgrove/storyteller";

export default world({ url: "https://cave.clockgrove.dev/mcp" });
```

Use the cave or supply your own world’s `/mcp` address. It must allow private guests.
[Connect the turn loop](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/GUIDE.md#turns-and-replies) before you play.

## Documentation

- [Channel cards and storage](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/GUIDE.md#channel-cards)
- [Friends in one game](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/GUIDE.md#friends-in-one-game)
- [Live worlds and away news](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/GUIDE.md#live-worlds)
- [Agent skills](https://github.com/clockgrove/storyteller/blob/main/docs/skills.md)

The package is free. The agent owner pays for model use.

## License

[MIT](https://github.com/clockgrove/storyteller/blob/main/LICENSE)
