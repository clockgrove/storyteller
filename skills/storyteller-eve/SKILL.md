---
name: storyteller-eve
description: Add @clockgrove/storyteller to an existing eve agent or configure its world extension, channel cards, live play or store. Skip template deployment, generic eve work and troubleshooting silence.
---

# Extend an existing eve agent

Use when the project already owns its agent. For the ready-made app use storyteller-setup.
Check [compatibility](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/README.md#compatibility)
first. Use Node 24 or later and eve 1.29.0. Get owner approval before changing eve versions.

Run `npm install @clockgrove/storyteller`. Create agent/extensions/world.ts with this
[starter](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/README.md#use-it)
or merge the options into an existing extension.

```ts
import world from "@clockgrove/storyteller";

export default world({ url: "https://cave.clockgrove.dev/mcp" });
```

- Replace the sample URL with the owner's /mcp endpoint on Clockgrove 0.325.0 or later.
  Check that it allows private guest play. For a [live town](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/README.md#live-worlds)
  require sharedGuests and add `live: true` to the options.
- Match the agent's channels. Export each card from its channel file and pass it in cards
  under the file's base name. Follow the starter's full example for formatting and pace.
- Solo games can stay in conversation state. For durable storage pass store and secret as in
  the starter's Redis example. Have the owner set STORYTELLER_SECRET (16+ characters)
  in their secret manager. Never ask for secrets in chat. Check the
  [invitation requirements](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/README.md#friends-in-one-game)
  before enabling shared private games.

For every game, including solo play, follow the
[harness instructions](https://github.com/clockgrove/storyteller/blob/main/packages/storyteller/README.md#friends-in-one-game).
Copy the template's lib/loop.ts with its spend.ts and store.ts dependencies, preserving
any existing store and spending rules. In `agent/agent.ts`, import the named loop export
and mount it as `experimental: { harness: loop }`. If the agent already has a harness,
integrate the loop's rules with it. A tool must answer before the storyteller narrates
a move. Check the backup model and spending limits with the owner.

Have the owner approve any paid deployment. Try a move in the existing channel and ask
what happened to verify the next turn remembers it.
