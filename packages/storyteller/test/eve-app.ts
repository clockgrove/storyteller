/**
 * The template as it ships, running in eve with people texting it: the real door, tools, instructions, saved state
 * and channel events. Only the edges stand in: the world (fake-cave.ts), the model and the phone network (texting/).
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import type { FakeCave } from "./fake-cave.ts";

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

/** One thing the player's phone showed: words, maybe with a picture, or a voice message or a reaction. */
export interface Sent {
  to: string;
  text: string;
  picture?: { alt: string; type: string; start: string };
  voice?: string;
  reaction?: true;
}

export async function eveApp(t: TestContext, cave: Pick<FakeCave, "url" | "close">, env: Record<string, string>) {
  const app = mkdtempSync(join(tmpdir(), "storyteller-eve-"));
  const traces = join(app, "traces");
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
  change(agent, 'import { loopFor }', 'import { model } from "../lib/model.ts";\nimport { loopFor }');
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
    env: { ...process.env, TRACES: traces, WORLD_URL: cave.url, ...env, WHO_CAN_PLAY: "invited", STORYTELLER_SECRET: "a secret of the owner's own" },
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

  const sent = () => lines<Sent>("sent.jsonl");
  /** Texts the number, with any files the messaging service holds, waits for this many messages back, and returns them. */
  const gets = async (phone: string, text: string, messages = 1, files: { ref: string; type: string; name: string; size: number }[] = []): Promise<Sent[]> => {
    const before = sent().length;
    const { answer } = await (await fetch(`${site}/phone`, { method: "POST", body: JSON.stringify({ phone, text, files }) })).json();
    if (messages === 0) {
      assert.equal(answer, "out");
      return [];
    }
    await until(() => sent().length >= before + messages, `no answer to "${text}"`);
    const back = sent().slice(before);
    assert.ok(back.every(({ to }) => to === phone), "an answer goes only to whoever wrote");
    return back;
  };
  const says = async (phone: string, text: string, messages = 1) => (await gets(phone, text, messages)).map((message) => message.text);
  return { gets, says, sent, lines, said, traces };
}
