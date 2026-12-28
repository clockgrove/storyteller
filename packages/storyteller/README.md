<img src="https://media.githubusercontent.com/media/clockgrove/storyteller/main/assets/icon.png" width="120" height="120" alt="A fox reading a book, with a leaf for a bookmark">

# Storyteller

[![npm](https://img.shields.io/npm/v/@clockgrove/storyteller)](https://www.npmjs.com/package/@clockgrove/storyteller)
[![CI](https://github.com/clockgrove/storyteller/actions/workflows/ci.yml/badge.svg)](https://github.com/clockgrove/storyteller/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/node/v/@clockgrove/storyteller)](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/package.json)
[![License](https://img.shields.io/github/license/clockgrove/storyteller)](https://github.com/clockgrove/storyteller/blob/main/LICENSE)

**Storyteller turns your chat messages into moves in a Clockgrove world and tells you what happens.**

> **Player** — go north
>
> **Storyteller** — A brass rail holds old charts flat against the sea breeze.

From a recorded [lighthouse game](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/test/private-world.test.ts). The reply is the extension’s description of the chart gallery.

## Compatibility

Use **eve 1.29.0** with **Node.js 24 or later** and a world running **Clockgrove 0.325.0 or later**. The template uses Node.js 26.x. If your agent uses another version of eve, switch to 1.29.0 before installing Storyteller.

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
