import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { callTool, listTools } from "../extension/lib/world.ts";
import { fakeWorld, type FakeWorld } from "./fake-world.ts";

let world: FakeWorld;
before(async () => void (world = await fakeWorld()));
after(() => world.close());

test("the storyteller calls the world through the official MCP SDK and nothing hand-written", async () => {
  const source = readFileSync(new URL("../extension/lib/world.ts", import.meta.url), "utf8");
  const imports = [...source.matchAll(/^import\s+(.+?)\s+from\s+"([^"]+)"/gms)].map(([, names, from]) => [from, names]);
  assert.deepEqual(imports.map(([from]) => from), ["@modelcontextprotocol/client"]);
  assert.match(imports[0]![1]!, /\bClient\b/);
  assert.match(imports[0]![1]!, /\bStreamableHTTPClientTransport\b/);
  assert.doesNotMatch(source, /\bfetch\(|jsonrpc/, "no request of its own");

  assert.deepEqual(await listTools(world.url), ["look", "act", "recap"]);
  const reply = await callTool(world.url, "start_game", {});
  assert.ok(reply.reached && typeof reply.value.gameId === "string");
  assert.ok(world.methods.indexOf("initialize") < world.methods.indexOf("tools/call"), "the SDK's own handshake came first");
});
