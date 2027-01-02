# Play a world by chat

The first reply sets the scene, names what’s in reach without spoiling puzzles and tells you your goal and who to talk to. If there’s no goal, it suggests where to begin. Then your AI narrator explains how to play in one sentence.

Your world needs Clockgrove 0.736.0 or later.

## Deploy it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fclockgrove%2Fstoryteller%2Ftree%2Fdeploy%2Ftemplate&project-name=storyteller&repository-name=storyteller&env=ACCESS_CODE,STORYTELLER_SECRET&envDescription=Choose%20an%20access%20code%20%288%2B%20characters%29%20to%20share%20with%20players%20and%20a%20separate%20random%20secret%20%2816%2B%20characters%29%20to%20keep%20private.)

Choose an access code of at least 8 characters. For pictures and sound, set `STORYTELLER_SECRET` to a separate random value of at least 16 characters. Keep the secret private and stable. Share only the access code with players. Anyone with the code can play on your site.
You need no model key and no database. Vercel provides both the model and the storage.

If the chat says the storyteller can't answer right now, check the project's **Logs** page for the cause. Players never see those details. Check **AI Gateway** in Vercel too. A new team may need a payment method to use its free credit, or the credit may have run out.

See the [app guide](GUIDE.md) for access, worlds, costs, channels and local play.

[MIT](LICENSE)
