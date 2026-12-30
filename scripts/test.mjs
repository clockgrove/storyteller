import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const suites = [
  { cwd: "packages/storyteller", pattern: "test/*.test.ts" },
  { cwd: "template", pattern: "lib/*.test.ts" },
  { cwd: ".", pattern: "scripts/*.test.mjs" },
];
const args = process.argv.slice(2);
const files = args.filter((arg) => !arg.startsWith("-"));
const flags = args.filter((arg) => arg.startsWith("-") && arg !== "--all");
const long = (file) => /\.long\.test\.(ts|mjs)$/.test(file);

function discover() {
  return suites.flatMap(({ cwd, pattern }) => globSync(join(cwd, pattern), { cwd: root })).sort();
}

// Compare the checked-out merge result to its base. Never pass paths from a diff to a shell.
function changed(base) {
  if (!base) throw new Error("TEST_BASE must name the merge base commit");
  const diff = execFileSync("git", ["diff", "--name-only", "-z", "--no-renames", base, "HEAD", "--"], {
    cwd: root, encoding: "utf8",
  });
  return new Set(diff.split("\0"));
}

if (flags.includes("--changed-long")) {
  const edits = changed(process.env.TEST_BASE);
  console.log(discover().some((file) => long(file) && edits.has(file)));
  process.exit(0);
}

if (!files.length) {
  const edits = !args.includes("--all") && process.env.TEST_BASE ? changed(process.env.TEST_BASE) : undefined;
  files.push(...discover().filter((file) => args.includes("--all") || !long(file) || edits?.has(file)));
}

process.env.NODE_COMPILE_CACHE ??= join(tmpdir(), "storyteller-node-cache");
const guard = new URL("./unit.mjs", import.meta.url).href;
const suiteOf = (file) => suites.find(({ cwd }) => file.startsWith(cwd === "." ? "scripts/" : cwd + "/"));
for (const file of files) {
  if (!suiteOf(file) || !existsSync(resolve(root, file))) {
    console.error(`no such test file: ${file} (give its path from the repository's root)`);
    process.exit(2);
  }
}

for (const suite of suites) {
  for (const isLong of [false, true]) {
    const paths = files.filter((file) => suiteOf(file) === suite && long(file) === isLong);
    if (!paths.length) continue;
    const preload = isLong ? [] : ["--import", guard];
    const run = spawnSync(process.execPath, [...preload, "--test", ...flags, ...paths.map((file) => resolve(root, file))], {
      cwd: resolve(root, suite.cwd),
      stdio: "inherit",
    });
    if (run.error) throw run.error;
    if (run.status !== 0) process.exitCode = 1;
  }
}
