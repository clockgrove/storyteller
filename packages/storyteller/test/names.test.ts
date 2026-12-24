import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../../", import.meta.url);
const places = ["packages/storyteller/extension", "packages/storyteller/test", "template/agent", "template/lib", "template/evals", "template/app"];

function files(path: string): string[] {
  const at = new URL(path, root);
  if (!statSync(at).isDirectory()) return [path];
  return readdirSync(at).flatMap((name) => files(`${path}/${name}`));
}

// The word is built here, so this file doesn't hold it either.
test('code and tests call the storyteller "storyteller", by no other name', () => {
  const word = new RegExp(`\\b${"ho"}st\\b`, "i");
  for (const file of places.flatMap(files)) {
    const text = readFileSync(new URL(file, root), "utf8");
    assert.doesNotMatch(file, word, file);
    assert.doesNotMatch(text, word, file);
  }
});
