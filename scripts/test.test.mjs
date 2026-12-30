import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), "test-runner-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ["scripts", "packages/storyteller/test", "template/lib"])
    mkdirSync(join(cwd, dir), { recursive: true });
  for (const script of ["test.mjs", "unit.mjs"])
    copyFileSync(join(import.meta.dirname, script), join(cwd, "scripts", script));

  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_COMPILE_CACHE;
  delete env.TEST_BASE;
  const write = (path, text) => writeFileSync(join(cwd, path), text);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  function run(...args) {
    return spawnSync(process.execPath, ["scripts/test.mjs", ...args], { cwd, env, encoding: "utf8" });
  }
  return { cwd, env, git, write, run };
}

test("units, named files, all tests and changed long tests share the selected cache", (t) => {
  const { cwd, env, git, write, run } = workspace(t);
  const unit = "packages/storyteller/test/a.test.ts";
  const long = "template/lib/b.long.test.ts";
  const other = "template/lib/c.long.test.ts";
  const renamed = "template/lib/moved file.long.test.ts";
  const log = join(cwd, "results");
  const record = (file) => write(file, `
    import { appendFileSync } from "node:fs";
    appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(file)} + " " + process.env.NODE_COMPILE_CACHE + "\\n");
  `);
  function expect(args, files) {
    write("results", "");
    const result = run(...args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const cache = env.NODE_COMPILE_CACHE ?? join(tmpdir(), "storyteller-node-cache");
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").sort(), files.map((f) => f + " " + cache).sort());
  }

  git("init", "-q");
  [unit, long, other].forEach(record);
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.org", "commit", "-qm", "base");
  expect([], [unit]);
  expect([long], [long]);
  env.NODE_COMPILE_CACHE = join(cwd, "custom");
  expect(["--all"], [unit, long, other]);
  env.TEST_BASE = git("rev-parse", "HEAD");
  assert.equal(run("--changed-long").stdout.trim(), "false");
  git("mv", long, renamed);
  record(renamed);
  git("-c", "user.name=t", "-c", "user.email=t@example.org", "commit", "-qam", "rename");
  assert.equal(run("--changed-long").stdout.trim(), "true");
  expect([], [unit, renamed]);
});

test("unit guard rejects indirect real fixtures, databases and browser launches with a rename instruction", (t) => {
  const { write, run } = workspace(t);
  write("template/lib/a.test.ts", 'import "./helper.ts";');
  for (const code of ['import "./local-world.ts";', 'import "./eve-app.ts";', 'import "node:sqlite";',
    'import { spawnSync } from "node:child_process"; spawnSync("chromium");']) {
    write("template/lib/local-world.ts", "");
    write("template/lib/eve-app.ts", "");
    write("template/lib/helper.ts", code);
    const result = run("--all");
    assert.equal(result.status, 1);
    assert.match(result.stdout + result.stderr, /Rename the test to \*\.long\.test\.ts/);
  }
});
