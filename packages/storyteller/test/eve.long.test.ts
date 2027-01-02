/** Two people play one game by text, with the template as it ships (eve-app.ts). The model's file holds every word any model was given. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { eveApp } from "./eve-app.ts";
import { fakeCave } from "./fake-cave.ts";

const [ADA, BO, CY] = ["+15551234567", "+447700900123", "+15557654321"] as const;

test("two people text one number and play one game, and each one's model reads only their own side", { timeout: 120_000 }, async (t) => {
  const cave = await fakeCave();
  const { says, sent, lines } = await eveApp(t, cave, { PLAYERS: ADA });

  // Bo is nobody yet: no answer, and no model.
  await says(BO, "OUTSIDER here, let me in", 0);
  await says(ADA, "hi, I'm Ada");
  const [heard] = await says(ADA, "can I hear it again? listen");
  assert.deepEqual(cave.calls.filter(call => call.name === "play_act").map(call => call.arguments.action),
    [{ kind: "attempt", text: "listen" }]);
  assert.deepEqual(JSON.parse(heard!).steps, [{ did: "listen", told: "A low hum comes from under the hill." }]);
  const [invitation, reply] = await says(ADA, "can i bring a mate", 2);
  assert.match(invitation!, /^Come and play a small world with me\.[^]*\+1 555 010 0199[^]*Invitation: \S+/);
  assert.doesNotMatch(reply!, /Come and play|[A-Z2-9]{4}-[A-Z2-9]{4}/);
  assert.ok(sent().every(({ to }) => to === ADA), "nobody has written to Bo");
  const [welcome] = await says(BO, `${invitation}\n\nBo`);
  assert.deepEqual(JSON.parse(welcome!).tellThemFirst.alsoInThisGame, ["Ada"]);
  assert.match((await says(CY, `CYWORD ${invitation}`))[0]!, /already been used/);

  const told = async (phone: string, text: string) => JSON.parse((await says(phone, text))[0]!);
  assert.deepEqual((await told(ADA, "do go mouth, go stairs")).since, [{ what: "Bo arrived." }]);
  assert.deepEqual((await told(BO, "do light lantern")).since, [{ what: "Ada left." }]);
  const adasStory = await told(ADA, "what happened?");
  assert.deepEqual([adasStory.since, adasStory.latest.at(-1).text], [[{ what: "The hum stops." }], "The hum stops."]);
  const bosStory = await told(BO, "what happened?");
  assert.deepEqual([bosStory.since, bosStory.latest], [[], ["Ada left.", "light lantern", "The hum stops."].map(text => ({ text }))]);
  assert.match(JSON.stringify((await told(ADA, "do take stone")).steps), /You won the game/);
  assert.deepEqual((await told(BO, "lol")).since, [{ what: "Ada won the game." }]);
  assert.deepEqual([cave.games.length, cave.games[0]!.visitors.length, cave.games[0]!.outcome], [1, 2, "won"]);

  // Every request to the model, by whose thread it was for.
  const requests = lines<{ userMessages: string[] }>("model.jsonl");
  const read = (first: RegExp) => JSON.stringify(requests.filter(({ userMessages }) => first.test(userMessages[0]!)));
  const [ada, bo] = [read(/I'm Ada/), read(/Come and play/)];
  assert.equal(requests.filter(({ userMessages }) => /I'm Ada|Come and play/.test(userMessages[0]!)).length, requests.length);
  assert.doesNotMatch(ada + bo, /OUTSIDER|CYWORD/, "no message from someone not let in reached a model");
  assert.match(ada, /Wet steps going down/);
  assert.doesNotMatch(bo, /Wet steps|Wind at|to stairs|take stone/, "Bo's model reads nothing of Ada's side");
  assert.match(bo, /light lantern/);
  assert.doesNotMatch(ada, /Bo lit|"did\W+light lantern|lantern \(lit\)/, "nor Ada's of Bo's");
  assert.doesNotMatch(ada, new RegExp(invitation!.match(/Invitation: (\S+)/)![1]!), "nor the invitation's code");
});
