// `pnpm test` runs every package's tests. `pnpm test <file>...` runs only the files named, each in
// its own package's folder, so one test can be checked without the whole suite. An argument that
// starts with `-` goes to Node, such as `--test-name-pattern=<name>`.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";

const PACKAGES = ["packages/storyteller", "template"];
const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith("-"));
const files = args.filter((arg) => !arg.startsWith("-"));

const folderOf = (file) =>
  PACKAGES.find((dir) => file.startsWith(`${dir}/`) && existsSync(resolve(root, file)));
const unknown = files.filter((file) => folderOf(file) === undefined);
if (unknown.length > 0) {
  console.error(`no such test file: ${unknown.join(", ")} (give its path from the repository's root)`);
  process.exit(2);
}

let failed = false;
if (files.length === 0)
  failed = spawnSync("pnpm", ["-r", "test", ...flags], { cwd: root, stdio: "inherit" }).status !== 0;
for (const dir of PACKAGES) {
  const own = files.filter((file) => folderOf(file) === dir).map((file) => relative(dir, file));
  if (own.length === 0) continue;
  const run = spawnSync(process.execPath, ["--test", ...flags, ...own], {
    cwd: resolve(root, dir),
    stdio: "inherit",
  });
  if (run.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
