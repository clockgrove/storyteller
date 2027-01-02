import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { promisify } from "node:util";

import { VercelSandbox } from "eve/sandbox/vercel";

import vercel from "../vercel.json" with { type: "json" };
import { regionFromVercelId, withRegion } from "./region.ts";

const run = promisify(execFile);
const template = new URL("..", import.meta.url).pathname;

/** A copy of what setup reads and writes, so a test never changes this checkout's vercel.json. */
async function copy() {
  const dir = await mkdtemp(join(tmpdir(), "setup-"));
  for (const path of ["scripts/setup.ts", "lib/region.ts", "vercel.json"]) await cp(join(template, path), join(dir, path));
  // Starts from a known region, so the tests hold whatever region this checkout has set.
  const config = join(dir, "vercel.json");
  await writeFile(config, withRegion(await readFile(config, "utf8"), "iad1"));
  return dir;
}

async function setup(dir: string, ...args: string[]) {
  const env = { ...process.env };
  delete env.WORLD_URL;
  return run(process.execPath, [join(dir, "scripts/setup.ts"), ...args], { cwd: dir, env });
}

const regions = async (dir: string) => JSON.parse(await readFile(join(dir, "vercel.json"), "utf8")).regions;

test("a world's function region is read from x-vercel-id", () => {
  assert.equal(regionFromVercelId("sfo1::pdx1::abcde-1766534400000-0123456789ab"), "pdx1");
  assert.equal(regionFromVercelId("fra1::cdg1::x"), "cdg1");
  // A cached or static answer names no function region.
  assert.equal(regionFromVercelId("sfo1::abcde-1766534400000"), undefined);
  assert.equal(regionFromVercelId(null), undefined);
  assert.equal(regionFromVercelId("sfo1::mars1::x"), undefined);
});

test("setting the region keeps every other setting in vercel.json", () => {
  const before = JSON.stringify({ $schema: "s", regions: ["iad1"], daemons: { d: { instances: { iad1: 1 } } } });
  assert.deepEqual(JSON.parse(withRegion(before, "pdx1")), {
    $schema: "s",
    regions: ["pdx1"],
    daemons: { d: { instances: { iad1: 1 } } },
  });
  assert.deepEqual(JSON.parse(withRegion("", "lhr1")), { regions: ["lhr1"] });
  assert.throws(() => withRegion(before, "mars1"), /not a Vercel region/);
});

test("setup sets the function region it is given", async () => {
  const dir = await copy();
  const { stdout } = await setup(dir, "--region", "pdx1");
  assert.deepEqual(await regions(dir), ["pdx1"]);
  assert.match(stdout, /will run in pdx1, Portland \(Oregon\), USA \(was iad1\)/);
  await assert.rejects(setup(dir, "--region", "mars1"), /mars1 is not a Vercel region/);
  assert.deepEqual(await regions(dir), ["pdx1"]);
});

test("setup works out the region of a world on Vercel", async () => {
  const world = createServer((_, response) => {
    response.writeHead(405, { "x-vercel-id": "sfo1::pdx1::abcde-1766534400000-0123456789ab" }).end();
  });
  await new Promise<void>((resolve) => world.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = world.address() as { port: number };
    const dir = await copy();
    const { stdout } = await setup(dir, `http://127.0.0.1:${port}/mcp`);
    assert.match(stdout, /runs in pdx1/);
    assert.deepEqual(await regions(dir), ["pdx1"]);
  } finally {
    world.close();
  }
});

test("setup reads the world's address from .env.local as dotenv writes it", async () => {
  const world = createServer((_, response) => {
    response.writeHead(405, { "x-vercel-id": "fra1::cdg1::abcde-1766534400000-0123456789ab" }).end();
  });
  await new Promise<void>((resolve) => world.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = world.address() as { port: number };
    const dir = await copy();
    await writeFile(join(dir, ".env.local"), `# my world\nexport WORLD_URL="http://127.0.0.1:${port}/mcp" # the cave\n`);
    const { stdout } = await setup(dir);
    assert.match(stdout, new RegExp(`Your world http://127\\.0\\.0\\.1:${port}/mcp runs in cdg1`));
    assert.deepEqual(await regions(dir), ["cdg1"]);
  } finally {
    world.close();
  }
});

test("setup asks, and changes nothing, when it can't tell where the world runs", async () => {
  const world = createServer((_, response) => response.writeHead(405).end());
  await new Promise<void>((resolve) => world.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = world.address() as { port: number };
    const dir = await copy();
    await assert.rejects(setup(dir, `http://127.0.0.1:${port}/mcp`), /Can't tell where .* runs\. Run again with --region/);
    assert.deepEqual(await regions(dir), ["iad1"]);
  } finally {
    world.close();
  }
});

test("the sandbox is created in the functions' region", async () => {
  const environment = mock.method(VercelSandbox, "environment");
  try {
    await import("../agent/sandbox.ts");
    assert.equal(environment.mock.callCount(), 1);
    assert.equal(environment.mock.calls[0].arguments[0]?.region, vercel.regions[0]);
  } finally {
    environment.mock.restore();
  }
});
