import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function read(path) {
  return readFileSync(new URL("../" + path, import.meta.url), "utf8");
}

test("Deploy with Vercel copies the released template", () => {
  const [, link] = read("template/README.md").match(/\[!\[Deploy with Vercel\]\(https:\/\/vercel.com\/button\)\]\(([^)]+)\)/);
  const button = new URL(link);
  assert.equal(button.origin + button.pathname, "https://vercel.com/new/clone");
  assert.deepEqual(button.searchParams.getAll("repository-url"), [
    "https://github.com/clockgrove/storyteller/tree/deploy/template",
  ]);
});

test("the standalone template installs exactly the package version being released", () => {
  const pkg = JSON.parse(read("packages/storyteller/package.json"));
  const template = JSON.parse(read("template/package.json"));
  assert.equal(template.dependencies["@clockgrove/storyteller"], pkg.version);
});

test("CI requires deploy and releases advance only the tagged template", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "deploy-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (command, ...args) =>
    execFileSync(command, args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const git = (...args) => run("git", ...args);
  const check = () => run("bash", join(import.meta.dirname, "check-deploy.sh"), cwd);
  const deploy = (tag) => run("bash", join(import.meta.dirname, "deploy-commit.sh"), tag);

  git("init", "-b", "main");
  git("config", "user.name", "Release test");
  git("config", "user.email", "release@example.org");
  mkdirSync(join(cwd, "template"));
  mkdirSync(join(cwd, ".github/workflows"), { recursive: true });
  for (const tag of ["v0.1.0", "v0.2.0", "v0.3.0"]) {
    writeFileSync(join(cwd, "template/package.json"), JSON.stringify({ version: tag.slice(1) }));
    writeFileSync(join(cwd, ".github/workflows/release.yml"), "name: " + tag);
    git("add", ".");
    git("commit", "-m", tag);
    git("tag", tag);
  }

  git("branch", "deploy-preview");
  assert.throws(check, /Cannot find the Deploy with Vercel branch/);
  let parent;
  for (const tag of ["v0.1.0", "v0.2.0", "v0.3.0"]) {
    const commit = deploy(tag);
    assert.equal(git("ls-tree", commit), git("ls-tree", tag, "template"));
    assert.equal(git("show", "-s", "--format=%P", commit), parent ?? "");
    git("update-ref", "refs/heads/deploy", commit);
    git("update-ref", "refs/remotes/origin/deploy", commit);
    assert.equal(check(), commit + "\trefs/heads/deploy");
    parent = commit;
  }
  assert.throws(() => deploy("v0.2.0"));
});
