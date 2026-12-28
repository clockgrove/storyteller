---
name: storyteller-diagnose
description: Diagnose a silent Clockgrove Storyteller, refused replies or spending limits on web, iMessage or Slack. Skip initial setup, gameplay hints and unrelated chat outages.
---

# Find where a reply stopped

Use for a deployed Storyteller. For new channels use storyteller-setup. Ask which channel,
when it happened, what the player saw and whether others can play. Have the owner inspect
Vercel Logs privately at that time. Ask only for a redacted error category, never raw logs,
phone numbers, codes or secrets in chat.

1. **No turn starts.** On the web check ACCESS_CODE is set and the owner redeployed.
   For [silent texts](https://github.com/clockgrove/storyteller/blob/main/template/README.md#who-gets-in-by-text)
   compare the sender privately with PLAYERS. WHO_CAN_PLAY defaults to listed.
   A rejected text disappears before chat or model processing. Invited access needs a store.
   Try a listed sender before changing access. For [Slack](https://github.com/clockgrove/storyteller/blob/main/template/README.md#add-slack)
   mention the app every turn or DM it. The text list has no effect there.
   If nobody gets through, verify installation and event delivery against the channel guide.
2. **Can't answer right now.** Have the owner check [AI Gateway](https://github.com/clockgrove/storyteller/blob/main/template/README.md#deploy-it)
   for model credit, payment method and the project's daily budget. Only the owner should
   authorize spending. Wait for a budget reset or ask them to resolve billing.
3. **Explicit limit message.** Compare the wording with [spending limits](https://github.com/clockgrove/storyteller/blob/main/template/README.md#what-it-costs-and-who-pays).
   A daily player limit resets tomorrow. An exhausted conversation stays closed.
4. **Only one world fails.** Verify [WORLD_URL](https://github.com/clockgrove/storyteller/blob/main/template/README.md#point-it-at-your-own-world)
   ends in /mcp and is public. Check Clockgrove 0.325.0 or later and guest policy,
   including sharedGuests for a live town.

Retry one turn on the same channel. Report the observed cause or next check. Preserve saved games.
