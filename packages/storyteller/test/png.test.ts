import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { pngOf } from "../extension/lib/png.ts";

const svg = readFileSync(new URL("./desk-picture.svg", import.meta.url), "utf8");
const sizeOf = (png: Uint8Array) => [Buffer.from(png).readUInt32BE(16), Buffer.from(png).readUInt32BE(20)];

test("the picture the media desk draws as SVG becomes a sharp PNG with its words in it", async () => {
  const png = await pngOf(svg);
  assert.deepEqual([...png.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(sizeOf(png), [1280, 864], "twice the size the desk drew");
  const wordless = await pngOf(svg.replace(/<text[^]*?<\/text>/g, ""));
  assert.ok(png.length > wordless.length * 1.5, "a server with no fonts still draws the words");
});

test("a large drawing stays a size a phone takes", async () => {
  assert.deepEqual(sizeOf(await pngOf('<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024"/>')), [2048, 1024]);
});
