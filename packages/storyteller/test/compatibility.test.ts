import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

test("the eve peer matches the release tested in both the package and the template", () => {
  const storyteller = createRequire(import.meta.url);
  const template = createRequire(new URL("../../../template/package.json", import.meta.url));
  const { peerDependencies, devDependencies } = storyteller("../package.json");
  const version = storyteller("eve/package.json").version;
  assert.equal(peerDependencies.eve, version);
  assert.equal(devDependencies.eve, version);
  assert.equal(template("./package.json").dependencies.eve, version);
  assert.equal(template("eve/package.json").version, version);
});
