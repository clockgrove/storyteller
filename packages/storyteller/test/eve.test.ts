/**
 * The template as it ships, running in eve with two people texting it: the real door, tools, instructions, saved
 * state and channel events. Only the edges stand in: the world (fake-cave.ts), the model and the phone network
 * (texting/). The model's file holds every word any model was given.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { fakeCave } from "./fake-cave.ts";

const [ADA, BO, CY] = ["+15551234567", "+447700900123", "+15557654321"] as const;
const template = fileURLToPath(new URL("../../../template", import.meta.url));
const texting = fileURLToPath(new URL("./texting", import.meta.url));

const freePort = async () => {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
};

/** Changes one thing in a file, and fails if it isn't there to change. */
const change = (file: string, from: string, to: string) => {
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes(from), `${file} has ${from}`);
  writeFileSync(file, text.replace(from, () => to));
};

test("two people text one number and play one game, and each one's model reads only their own side", { timeout: 120_000 }, async (t) => {
  const app = mkdtempSync(join(tmpdir(), "storyteller-eve-"));
  const traces = join(app, "traces");
  const cave = await fakeCave();
  let stopEve = async () => {};
  t.after(async () => {
    await stopEve();
    cave.close();
    rmSync(app, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  mkdirSync(traces);
  for (const name of ["agent", "lib", "package.json", "tsconfig.json", "vercel.json"]) cpSync(join(template, name), join(app, name), { recursive: true });
  symlinkSync(join(template, "node_modules"), join(app, "node_modules"));
  cpSync(join(texting, "store.ts"), join(app, "lib/store.ts"));
  cpSync(join(texting, "model.ts"), join(app, "lib/model.ts"));
  cpSync(join(texting, "phone.ts"), join(app, "agent/channels/phone.ts"));
  const agent = join(app, "agent/agent.ts");
  writeFileSync(agent, readFileSync(agent, "utf8").replace(/model: "[^"]+"/, "model").replace(/\n\s*reasoning: "[^"]+",/, ""));
  change(agent, 'import { loop }', 'import { model } from "../lib/model.ts";\nimport { loop }');
  change(join(app, "agent/extensions/world.ts"), "cards: { eve }", "cards: { eve, phone }");
  change(join(app, "agent/extensions/world.ts"), "import { card as eve }", 'import { card as phone } from "../channels/phone.ts";\nimport { card as eve }');

  // The test's model is its own, so eve reads this empty list of models and doesn't fetch the gateway's.
  mkdirSync(join(app, ".eve/cache"), { recursive: true });
  const catalog = { kind: "eve-model-catalog-cache", version: 2, fetchedAt: new Date().toISOString(), models: [], providerAliases: {} };
  writeFileSync(join(app, ".eve/cache/model-catalog.json"), JSON.stringify(catalog));

  const port = await freePort();
  const log = openSync(join(traces, "eve.log"), "w");
  const eve = spawn(process.execPath, [join(template, "node_modules/eve/bin/eve.js"), "dev", "--no-ui", "--port", String(port)], {
    cwd: app, detached: true, stdio: ["ignore", log, log],
    env: { ...process.env, TRACES: traces, WORLD_URL: cave.url, WHO_CAN_PLAY: "invited", PLAYERS: ADA, STORYTELLER_SECRET: "a secret of the owner's own" },
  });
  const stopped = new Promise((done) => eve.once("exit", done));
  stopEve = async () => {
    if (eve.exitCode === null) process.kill(-eve.pid!, "SIGKILL");
    await stopped;
  };
  const lines = <T>(name: string): T[] => {
    const file = join(traces, name);
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  };
  const said = () => `eve said:\n${readFileSync(join(traces, "eve.log"), "utf8").slice(-2000)}`;
  const until = async (ready: () => boolean | Promise<boolean>, what: string) => {
    for (const end = Date.now() + 45_000; !(await ready()); await wait(50)) {
      if (Date.now() > end || eve.exitCode !== null) assert.fail(`${what}. ${said()}`);
    }
  };
  const site = `http://127.0.0.1:${port}/eve/v1`;
  await until(() => fetch(`${site}/health`).then(({ ok }) => ok, () => false), "eve did not start");

  const sent = () => lines<{ to: string; text: string }>("sent.jsonl");
  /** Texts the number, waits for this many messages back, and returns them. */
  const says = async (phone: string, text: string, messages = 1): Promise<string[]> => {
    const before = sent().length;
    const { answer } = await (await fetch(`${site}/phone`, { method: "POST", body: JSON.stringify({ phone, text }) })).json();
    if (messages === 0) {
      assert.equal(answer, "out");
      return [];
    }
    await until(() => sent().length >= before + messages, `no answer to "${text}"`);
    const back = sent().slice(before);
    assert.ok(back.every(({ to }) => to === phone), "an answer goes only to whoever wrote");
    return back.map((message) => message.text);
  };

  // Bo is nobody yet: no answer, and no model.
  await says(BO, "OUTSIDER here, let me in", 0);
  await says(ADA, "hi, I'm Ada");
  const [invitation, reply] = await says(ADA, "can i bring a mate", 2);
  assert.match(invitation!, /^Come and play a small world with me\.[^]*\+1 555 010 0199[^]*Invitation: \S+/);
  assert.doesNotMatch(reply!, /Come and play|[A-Z2-9]{4}-[A-Z2-9]{4}/);
  assert.ok(sent().every(({ to }) => to === ADA), "nobody has written to Bo");
  const [welcome] = await says(BO, `${invitation}\n\nBo`);
  assert.deepEqual(JSON.parse(welcome!).tellThemFirst.alsoInThisGame, ["Ada"]);
  assert.match((await says(CY, `CYWORD ${invitation}`))[0]!, /already been used/);

  const told = async (phone: string, text: string) => JSON.parse((await says(phone, text))[0]!);
  assert.deepEqual((await told(ADA, "do go mouth, go stairs")).since, ["Bo arrived."]);
  assert.deepEqual((await told(BO, "do light lantern")).since, ["Ada left."]);
  const adasStory = await told(ADA, "what happened?");
  assert.deepEqual([adasStory.since, adasStory.steps.at(-1)], [["The hum stops."], "The hum stops."]);
  const bosStory = await told(BO, "what happened?");
  assert.deepEqual([bosStory.since, bosStory.steps], [undefined, ["Ada left.", "light lantern", "The hum stops."]]);
  assert.equal((await told(ADA, "do take stone")).steps[0].gameOver, "won");
  assert.deepEqual((await told(BO, "lol")).since, ["Ada won the game."]);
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
