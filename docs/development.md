# Work on this repository

You need Node.js 26 and pnpm 12.

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` runs unit tests. `pnpm test:all` runs everything. Neither calls a model or costs money.
Run named files from the root with `pnpm test packages/storyteller/test/away.long.test.ts`.
Use `*.long.test.ts` for a real world, database, browser or the eve app. Changes run units plus edited long files.
For local worlds install OpenSSL and PostgreSQL with pgvector as described below.

`pnpm eval` plays the whole cave and checks a separate first reply. A model classifies the first reply: what it opens with, the purpose, each thing in reach, the AI narrator and whether every claim comes from the world. Each question has one right answer. Play and judging both cost money. It needs an AI Gateway credential in `template/.env.local`, which `npx eve link` puts there. Set `WORLD_URL` to play a world on your machine.

## Play with friends or visit a town

From the repository root, use Node.js 26, pnpm 12, OpenSSL and local PostgreSQL (tested with 18) with pgvector 0.8.6+ in the 0.8 series or 1.0.x. Put PostgreSQL’s bin directory on PATH or make `pg_config` available. Run as a non-root user. After `pnpm install`, put `AI_GATEWAY_API_KEY` or a current `VERCEL_OIDC_TOKEN` in `template/.env.local`.

- `pnpm eval:friends` plays 13 messages across two threads, forwards an invitation and takes back an act by agreement.
- `pnpm eval:town` plays 12 messages between two guests, including a catch-up after one goes quiet.

Each command starts and removes its own local lighthouse world, ignoring `WORLD_URL`. Both check what happened and what each guest heard after they went to different rooms. The AI SDK sends the conversations to the template’s Gateway model. Allow roughly ten cents per run as a planning estimate based on the cave. Actual charges depend on token usage and tool calls. A failed run can still incur charges.
