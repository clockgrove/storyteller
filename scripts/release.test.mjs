import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
