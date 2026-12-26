# Play a world by chat

This app lets people play a [Clockgrove](https://github.com/clockgrove/clockgrove) world by chatting with it. Clockgrove runs worlds: places with people, things and rules that remember what happened.

It starts with a small cave. You write "grab the lantern and go outside", and the world tells you what happens.

## Deploy it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fclockgrove%2Fstoryteller%2Ftree%2Fmain%2Ftemplate&project-name=storyteller&repository-name=storyteller&env=ACCESS_CODE&envDescription=Make%20up%20a%20code%20of%208%20or%20more%20characters.%20You%20type%20it%20to%20open%20the%20chat%2C%20and%20give%20it%20to%20the%20people%20you%20want%20to%20play.)

1. Click the button and sign in to Vercel.
2. Make up an **access code** of at least 8 characters. A short phrase is good.
3. Click **Deploy** and wait for it to finish.
4. Open the site, type your access code, and press **Start playing**.

You need no model key and no database. Vercel provides both the model and the storage.

If the chat says the storyteller can't answer right now, the model refused. Players never see why. Look at the **AI Gateway** page in Vercel: a new team may have to add a payment method before its free model credit works, or your credit may be used up. The project's **Logs** page has the exact reason.

## Who can play

Only people with the access code. Without a code, the chat stays closed.

To let a friend play, send them the link and the code. Each browser gets its own game, unless they join yours: see [Play with friends](#play-with-friends).

To shut everyone out, change `ACCESS_CODE` in your Vercel project under **Settings**, then **Environment Variables**. Then redeploy.

By text there is no code. You choose who gets in with `WHO_CAN_PLAY`: see [Who gets in by text](#who-gets-in-by-text).

### Play with friends

Ask in your own words, such as "can my friend Bo play too?". The storyteller answers with an invitation as a message of its own:

> Come and play a small world with me. You explore it by writing, and an AI tells the story.
>
> To join, send this whole message to +1 555 010 0199, and add the name you want to go by.
>
> Invitation: KTRW-7MQX
>
> It lets one person in, within 24 hours.

Forward it to one friend. They send it to the same number, or paste it into their own chat on your site, and you are both in one game. The storyteller never writes to anyone who hasn't written to it first.

You each keep your own chat, and it tells you only what you saw and heard yourself. When a friend does something you could perceive, your next reply starts with it.

Your world must let more than one visitor into a game. If it doesn't, the storyteller says so. Whoever started the game does the inviting.

A [store of your own](#keep-games-in-your-own-store) makes the invitation a short code, as above, and lets the storyteller tell your friend everyone's name. Without one, the code is a long one from the world, and the names you know follow it:

> Invitation: q3Zk…9Tw (in the game: Ada, Bo; also invited: Dee)

Those are you, the friends you have met in the game, and friends you invited before who may have joined since. Your friend is told all of them, and that someone invited later may be there too. Say who each invitation is for, so that the next friend can be told.

### Keep games in your own store

At first each game is kept with its chat, which needs nothing from you. To keep each person's games in your own store, such as Redis, return it from `ownersStore` in `lib/store.ts`, and add `STORYTELLER_SECRET` (16 characters or more) in your Vercel project under **Settings**, then **Environment Variables**. The secret seals each game's token in the store. The store also keeps each person's spending for the day across chats.

## Point it at your own world

1. In your Vercel project, open **Settings**, then **Environment Variables**.
2. Add `WORLD_URL` with your world's address. It ends in `/mcp`.
3. Redeploy.

Your world must be on the public internet, run Clockgrove 0.111 or later, and let guests start a private game.

### Enter a live world

A live world is a shared place that runs on its own clock, where your players meet other people. To send them there instead of starting private games, add `WORLD_LIVE` with the value `true` next to `WORLD_URL`, and redeploy. The world must run Clockgrove 0.210 or later and let guests into its shared space (`sharedGuests` in its visitor policy).

Each player comes in as a guest. The world keeps going between their messages, and each reply begins with what they missed. The storyteller doesn't message them on its own. What happens to a player who goes quiet is up to the world.

There are no invitations here. A friend comes in by writing to the storyteller too. By text, `WHO_CAN_PLAY` still decides who gets in, and with `invited` you add new friends to `PLAYERS` yourself.

Private games are kept as they were, and go on when you take `WORLD_LIVE` away.

Then move the storyteller next to it: see [Keep it near your world](#keep-it-near-your-world).

To give the storyteller a different manner, edit `agent/instructions.md`. How long it writes, in what form and at what pace is on each channel's card, the `card` its file in `agent/channels/` exports. `agent/extensions/world.ts` hands each card to the storyteller under the channel's file name.

## Keep it near your world

On Vercel the storyteller runs in Virginia (`iad1`) unless you choose a region. Keep it in the same region as your world, so each move travels a short way and the game's data stays in one place. Replies won't get much faster this way. Moving our own storyteller from Virginia to Oregon left them at about 2.2 seconds.

Get the code onto your computer as in [Add iMessage](#add-imessage), then run:

```sh
npm run setup
```

Setup plays the world at `WORLD_URL`, taking it from `.env.local` or the environment, or the cave if neither is set. If the world runs on Vercel, setup reads its region from the answer. Otherwise it lists Vercel's regions and asks which one is nearest to your world. To give the region yourself, or the world's address, run:

```sh
npm run setup -- --region pdx1
npm run setup -- https://your-world.example/mcp
```

Setup writes the region into `vercel.json`. Commit that file and push, or run `npx eve deploy`. The region takes effect on the next deployment.

To change the region later, run setup again, or edit `regions` in `vercel.json` yourself, even on GitHub, and deploy again. Vercel's [list of regions](https://vercel.com/docs/regions) names each code, such as `pdx1` for Oregon or `fra1` for Frankfurt.

Anything the storyteller sets up goes in that region too. Its sandbox follows `vercel.json`, and so do the stores eve's own setup creates, such as the Blob store from `npx eve add memory/file`. Run setup **before** you add one. A store made earlier stays where it was: eve keeps it so nothing is lost, and warns you. Saved chats are kept by Vercel Workflow, which Vercel runs and places itself.

**Check where the storyteller runs.** In your Vercel project, open **Settings**, then **Functions**: **Function Region** shows the region. Or ask the site itself:

```sh
curl -sI https://<your site> | grep -i x-vercel-id
```

The answer looks like `pdx1::pdx1::abcde-…`. The first code is where the request came in, and the second is where the storyteller ran. Each entry on the project's **Logs** page shows its region too.

## What it costs and who pays

You pay, not your players. Vercel bills your account for the model and for hosting.

- **The model.** One game of the cave costs about 2 cents. Vercel gives each team $5 of model credit a month until it buys credits.
- **Hosting.** Vercel's free plan includes an allowance for hosting and saved chats.

There are three limits:

- **One conversation** gets $1 of model use. Then whoever writes is told the chat has used all it has, and gets no more answers there. Their game is kept.
- **One person** gets $3 of model use a day. Then they are told to come back tomorrow, and their game is kept. Other people in the chat play on. Without a store (see above), a person's total is counted per chat.
- **Everything together** has no limit until you set one, except your credit. Open **AI Gateway**, then **Budgets**, then **Projects** in Vercel. Pick this project, enter an amount and choose **daily**. When it is spent, players see that the storyteller can't answer right now. Their games are kept, and they can go on when the budget resets.

Change the first two amounts in `lib/spend.ts`. A chat that somehow reaches $2 stops for good, with its game: "This chat has reached its limit". Change that backstop there too.

You can choose another model in `agent/agent.ts`. If it hasn't started to answer after 4 seconds, a second model takes over for the next 5 minutes. That one is named in `lib/loop.ts`. Some models need credits you have bought.

## Add iMessage

This uses [Linq](https://linqapp.com), which gives your app a phone number for iMessage and SMS. Linq has its own prices.

First get the code onto your computer. You need Node.js 26.

```sh
git clone <the address of your new repository>
cd storyteller
npm install
npx eve link
```

Pick the project you deployed. Then:

```sh
npx eve add channel/linq
```

Choose **Vercel Connect**. It creates a Linq account and number for you, or connects one you have. It also writes `agent/channels/linq.ts`.

You pay for everyone who plays by text, and the access code does not protect the number. So choose who gets in.

### Who gets in by text

In your Vercel project, open **Settings**, then **Environment Variables**, and add:

- `PLAYERS`: the phone numbers you let in, separated by commas, such as `+15551234567,+15557654321`. This keeps them out of the code.
- `WHO_CAN_PLAY`: one of these.
  - `listed`: only the numbers in `PLAYERS`. This is what you get without the setting.
  - `invited`: those, and any friend a player invites. A friend who got in stays in, and can invite others to games they start. This needs [your own store](#keep-games-in-your-own-store). Without one, only `PLAYERS` get in.
  - `anyone`: everyone who has the number. Set a budget first: see [What it costs](#what-it-costs-and-who-pays).
- `STORYTELLER_NUMBER`: the storyteller's own number, such as `+1 555 010 0199`. Invitations say to write to it.

A message from someone who isn't let in is dropped before any model or saved chat sees it, and gets no answer. The one exception is an invitation that is used or out of date: they are told to ask for a new one, in a fixed message.

To remove a guest, set `WHO_CAN_PLAY` to `listed`.

### Set up the channel

Then change `agent/channels/linq.ts` to this. Keep the name that was written inside `connectLinqCredentials`:

```ts
import { connectLinqCredentials } from "@vercel/connect/eve";
import { defaultLinqAuth, linqChannel } from "eve/channels/linq";

import { atTheDoor, SPENT } from "../../lib/door.ts";
import { screenWithFiles } from "../../lib/files.ts";
import { linqEvents, takeFiles } from "../../lib/linq.ts";

/** What this channel can do, for the storyteller. */
export const card = {
  write: {
    length: "After the first reply, at most 3 short sentences, about 300 characters.",
    first: "Three short parts with a blank line between them, about 450 characters in all.",
    format: "Plain text for a phone. No headings, lists or markdown.",
  },
  pace: "Quick and casual, like texting. Each message wants a reply soon.",
  turn: "One message is one turn. Messages sent together are one turn, and get one reply.",
  shows: "Your text. The world's own pictures and sound may go out beside it.",
  group: false,
  who: "sure" as const,
  // This channel posts invitations as messages of their own, and a friend writes to this number.
  // `door` says WHO_CAN_PLAY applies here, so a player hears when you must add their friend to PLAYERS first.
  invites: { to: process.env.STORYTELLER_NUMBER || undefined, door: true },
  // Pictures and voice memos come once MEDIA_DESK_URL is set.
  media: { pictures: true, sound: true },
  // Players can send photos and voice memos, where the world takes them.
  files: true,
};

const credentials = connectLinqCredentials("linq/my-world");

export default linqChannel({
  credentials,
  turnPolicy: "queue",
  // Sends replies with their pictures and sound, and an invitation on its own. When the model can't be reached,
  // players get one plain text and never the cause.
  events: linqEvents(credentials),
  // Linq's adapter drops blank lines when it converts markdown. Replies are plain text, so send them as they are.
  adapter(linq) {
    const post = linq.postMessage.bind(linq);
    linq.postMessage = (thread, message) =>
      post(thread, typeof message === "object" && "markdown" in message ? message.markdown : message);
    return linq;
  },
  async onMessage(ctx, message) {
    // Files come off first, so no model or saved chat ever gets one.
    const files = takeFiles(message);
    const auth = defaultLinqAuth(message);
    // Someone not let in stops here, before any model or saved chat sees their message.
    const answer = await atTheDoor(auth, message.author.userName, message.text);
    if (answer === "spent") await ctx.thread.post(SPENT);
    if (answer !== "in") return null;
    // Card numbers stop here too, and so do files the world doesn't take.
    const screened = await screenWithFiles(auth, message.text, files);
    if (screened.stopped !== null) {
      await ctx.thread.post(screened.stopped);
      return null;
    }
    message.text = screened.text;
    return { auth: screened.auth };
  },
});
```

With neither `PLAYERS` nor `WHO_CAN_PLAY`, nobody can play by text.

Give the storyteller the card. In `agent/extensions/world.ts`, import it and add it to `cards`:

```ts
import { WHO } from "../../lib/door.ts";
import { ownersStore } from "../../lib/store.ts";
import { LIVE, WORLD } from "../../lib/world.ts";
import { card as eve } from "../channels/eve.ts";
import { card as linq } from "../channels/linq.ts";

export default world({
  url: WORLD,
  live: LIVE,
  cards: { eve, linq },
  store: ownersStore(),
  secret: process.env.STORYTELLER_SECRET || undefined,
  door: WHO,
  desk: process.env.MEDIA_DESK_URL || undefined,
});
```

Deploy it:

```sh
npx eve deploy
```

Text your number to play.

**Without Vercel Connect:** choose **Use portable credentials** instead. In the file above, replace the `const credentials` line with this:

```ts
const credentials = { apiKey: process.env.LINQ_API_KEY!, signingSecret: process.env.LINQ_WEBHOOK_SECRET! };
```

Deploy. In Linq, create a webhook for `https://<your site>/eve/v1/linq` with the events `message.received`, `reaction.added` and `reaction.removed`. Set `LINQ_API_KEY` and `LINQ_WEBHOOK_SECRET` in your Vercel project, and deploy again.

### Pictures and sound by text

Players can get the world's pictures and sound in the thread. Your world needs a Clockgrove media desk, which is a service of its own next to the world. In your Vercel project, add:

- `MEDIA_DESK_URL`: the desk's address.
- `STORYTELLER_SECRET`: 16 characters or more, if you haven't set it yet. The storyteller won't start with a desk and no secret.

For private games, run Clockgrove 0.276.0 or later and allow the kinds of media you want in both `allowedMedia` and `guestMedia` in the world's visitor policy. The storyteller uses the player's game token to ask for a media pass and keeps it sealed. You can leave `sharedGuests` unset. If the world gives no pass, the words still come.

- A move brings the words and a picture of the place in one message.
- A look, the start of a game or a return after 30 minutes brings the words first. A painting follows as its own message, in up to a minute and a half. It is marked as made by AI.
- A move that changes nothing to see gets a thumbs-up on the player's message and no picture.
- A ten-second clip of the place comes as a voice memo on a return, or when a player asks how it sounds.

A player says "no more pictures" or "turn the sound on" in their own words. With sound on, each message brings a clip too, with voices made by AI. The words always tell everything. iMessage takes no alt text for pictures.

The desk's owner pays for paintings and voices. When its budget is spent, the player is told and goes on in words. Live worlds, the browser page and Slack get words only.

### Photos and voice memos from players

Players can text a photo or a voice memo, and leave it in the world for others to find. The world must run Clockgrove 0.244 or later and take photos or recordings from its players. Set `STORYTELLER_SECRET`, 16 characters or more. You don't need `MEDIA_DESK_URL` for this. A world that takes no files turns them away politely.

- Before the first one, the player reads who will see it and what checks it, in the world's own words. It goes nowhere until they say yes in their next message.
- They hear that it is being checked, and then that it passed or why it didn't.
- Once it has passed, they say where to leave it: "leave my photo here". They can ask to delete it later.
- A photo that someone finds comes as a picture with its words, and a recording as a voice memo.
- A message with words and a photo is one turn, and gets one reply.

The storyteller's model never gets the file. It goes from Linq to the world's media desk, and the storyteller then deletes Linq's copy. A file that never reached the desk, because the player said no or the check couldn't be made, stays at Linq for as long as Linq keeps it. Videos and other files are turned away.

## Add Slack

Get the code onto your computer as above, then:

```sh
npx eve add channel/slack
```

Choose **Vercel Connect**. It creates a Slack app and asks you to install it in your workspace. It also writes `agent/channels/slack.ts`. Add one line to that file, after `credentials`:

```ts
  turnPolicy: "queue",
```

Then add the channel's card to the same file:

```ts
/** What this channel can do, for the storyteller. */
export const card = {
  write: {
    length: "After the first reply, at most 4 short sentences.",
    first: "Three short parts with a blank line between them, about 500 characters in all.",
    format: "Slack text: *bold* for a name that matters, and no headings or tables.",
  },
  pace: "Bursts of messages while people are around, then quiet for hours.",
  turn: "A message that mentions you is one turn. Messages in between don't reach you.",
  shows: "Text and emoji.",
  group: true,
  who: "sure" as const,
};
```

In `agent/extensions/world.ts`, import it as you would Linq's, and add `slack` to `cards`.

Then run `npx eve deploy`.

Mention the app in a channel to start a game. Each person in a thread has their own game, and only you can confirm starting yours over. Mention the app each time you want it to act. You can also send it a direct message.

Anyone in your Slack workspace can play, and so can outside people in shared channels. `WHO_CAN_PLAY` doesn't apply to Slack. You pay.

To let players bring friends into one game from Slack, add `events: inviteEvents`, from `lib/invite.ts`, to the channel, and `invites: {}` to its card. The invitation is posted in the same thread.

**Without Vercel Connect:** choose **Use portable credentials** and make the Slack app yourself. The [eve Slack page](https://eve.dev/docs/channels/slack) lists the permissions and events. Use `https://<your site>/eve/v1/slack` as the request address. Set `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` in your Vercel project, then deploy.

## Run it on your computer

```sh
npm install
npx eve link
npm run dev
```

Open the address it prints. No access code is needed there. Set `WORLD_URL` in `.env.local` to play a world on your own machine.

`npm run eval` plays the whole cave with a real model, and costs about 2 cents. `CARD=long-form npm run eval` plays it again on a slow, long-form card, with several moves in each message.

## How it is made

The app uses [eve](https://eve.dev/docs), Vercel's framework for chat agents, and the [`@clockgrove/storyteller`](https://www.npmjs.com/package/@clockgrove/storyteller) package, which plays the world.

[MIT](LICENSE) licensed.
