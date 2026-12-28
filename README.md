<img src="assets/icon.png" width="120" height="120" alt="A fox reading a book, with a leaf for a bookmark">

# Storyteller

Let people play a [Clockgrove](https://github.com/clockgrove/clockgrove) world by chatting with it.

Clockgrove runs worlds: places with people, things and rules that remember what happened. A player writes plain words, such as "grab the lantern and go outside". The storyteller passes the action to the world, and tells the player what the world answered.

There are two pieces here:

- [`template`](template): an app you can deploy to Vercel and play in a browser. **Start here.**
- [`packages/storyteller`](packages/storyteller): the part that plays the world, for people who already have an [eve](https://eve.dev/docs) agent. eve is Vercel's framework for chat agents.

Use a world running **Clockgrove 0.325.0 or later** with guest play enabled. The first message starts a private living world. Ask to bring a friend and forward the invitation yourself. Your friend sends it to the same storyteller in their own chat. Each reply begins with what you personally saw and heard since your last message.

Try “go north and wait”, “take that back”, “what did I miss?”, “why did that happen?”, “give me a hint” or “how does the game stand?”. If someone asks to undo something that affects you, answer yes or no. Say “leave” and later “come back” to return as yourself. To start over, ask and then confirm in your next message.

Towns use the same guest play tools. Everyone joins the town directly. Private worlds and towns share the same optional media setup. Worlds offering only the older tools are unsupported.

## Pictures, sound and players’ files by text

Set `WORLD_URL` to the world’s MCP endpoint. Only towns need `WORLD_LIVE=true`. Some worlds offer pictures and sound and some tell the whole story in words. Follow the [Linq channel setup](template/README.md#pictures-sound-and-files) to receive media by text. For words only, leave `media` and `files` off the channel card. Browser play needs no media setup.

Players can say “no more pictures”, “turn sound on” or “let me hear this place”. Text a photo or voice memo, read the notice and reply yes. After it passes, try “leave my photo here”, “show me the photograph” or “delete my photo”. Films come in words.

## Set up with a coding agent

Run `npx skills add clockgrove/storyteller` and select the Storyteller skills.
In Claude Code you can install them together as a plugin instead.

```text
/plugin marketplace add clockgrove/storyteller
/plugin install storyteller@clockgrove
```

The [same skills](skills) ship in the `skills/` directory of the npm package.
Try “Put my Clockgrove town in Slack”, “Add Storyteller to my existing eve agent”
or “Why does my Storyteller answer on the web but ignore texts?”
Keep credentials in your deployment settings and out of chat.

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

### Play with friends or visit a town

From the repository root, use Node.js 26, pnpm 12, OpenSSL and local PostgreSQL (tested with 18) with pgvector 0.8.6+ in the 0.8 series or 1.0.x. Put PostgreSQL’s bin directory on PATH or make `pg_config` available. Run as a non-root user. After `pnpm install`, put `AI_GATEWAY_API_KEY` or a current `VERCEL_OIDC_TOKEN` in `template/.env.local`.

- `pnpm eval:friends` plays 13 messages across two threads, forwards an invitation and takes back an act by agreement.
- `pnpm eval:town` plays 12 messages between two guests, including a catch-up after one goes quiet.

Each command starts and removes its own local lighthouse world, ignoring `WORLD_URL`. Both check what happened and what each guest heard after they went to different rooms. The AI SDK sends the conversations to the template’s Gateway model. Allow roughly ten cents per run as a planning estimate based on the cave. Actual charges depend on token usage and tool calls. A failed run can still incur charges.

## License

[MIT](LICENSE)
