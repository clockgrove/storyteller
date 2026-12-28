---
name: storyteller-setup
description: Deploy or configure the Clockgrove Storyteller template for browser play, a custom world or town, iMessage, Slack, access or game storage. Skip unrelated bots, world authoring, existing custom eve agents and missing replies.
---

# Put a world in chat

Use for the template. For a custom eve agent use storyteller-eve. For silence use storyteller-diagnose.
Choose only the steps the player needs. The owner pays for model use. Have them enter secrets
directly in Vercel Settings → Environment Variables, never in chat or source. Redeploy after changes.

## First game

Have the owner open [Deploy it](https://github.com/clockgrove/storyteller/blob/main/template/README.md#deploy-it),
sign in, choose a private ACCESS_CODE of at least 8 characters and click Deploy.
No database or model key needed. They open the site, unlock it, press Start playing and try
“go north and wait”. Each browser gets its own game unless players
[join by invitation](https://github.com/clockgrove/storyteller/blob/main/template/README.md#play-with-friends).

## Change the world or storage

- Set [WORLD_URL](https://github.com/clockgrove/storyteller/blob/main/template/README.md#point-it-at-your-own-world)
  to a public address ending in /mcp. Require Clockgrove 0.325.0 or later and private guest play for private games.
- For a [live town](https://github.com/clockgrove/storyteller/blob/main/template/README.md#enter-a-live-world)
  require sharedGuests and set WORLD_LIVE to true. Players enter directly without invitations.
  Remove WORLD_LIVE to resume private games. A world may have [pictures and sound](https://github.com/clockgrove/storyteller/blob/main/template/README.md#pictures-sound-and-files).
- Games stay with chats by default. For [your own store](https://github.com/clockgrove/storyteller/blob/main/template/README.md#keep-games-in-your-own-store)
  return an async string get/set adapter from ownersStore in lib/store.ts. Have the owner provision
  storage and set a stable STORYTELLER_SECRET of at least 16 characters to seal game tokens.

## Add a channel

In a clone of the deployed template with Node 26, run `npm install` then `npx eve link`.
Have the owner select their project and approve Vercel Connect when adding the channel.

- [iMessage](https://github.com/clockgrove/storyteller/blob/main/template/README.md#add-imessage) — Run `npx eve add channel/linq`.
  The owner buys or connects a number. Copy the guide's [channel implementation](https://github.com/clockgrove/storyteller/blob/main/template/README.md#set-up-the-channel),
  preserving the generated credential name and access screen. The browser code offers no protection here.
  Default WHO_CAN_PLAY to listed and have the owner set comma-separated PLAYERS privately and STORYTELLER_NUMBER for invitations.
  [Invited access](https://github.com/clockgrove/storyteller/blob/main/template/README.md#who-gets-in-by-text) needs a store.
  Keep town guests listed. Get approval and set a budget before opening access to anyone.
- [Slack](https://github.com/clockgrove/storyteller/blob/main/template/README.md#add-slack) — Explain that workspace members and outsiders in shared channels can play regardless of WHO_CAN_PLAY.
  With owner consent run `npx eve add channel/slack`. A person approves the app installation.
  Add `turnPolicy: "queue",` after credentials and export the guide's card.

Register the card by channel file name in agent/extensions/world.ts alongside existing cards.
Run `npx eve deploy` with approval. Test by texting from a listed number or mentioning the Slack app each turn.
