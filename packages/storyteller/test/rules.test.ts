import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { rulesInstructions, worldRules } from "../extension/lib/world.ts";

/** A world whose server gives these instructions when a client connects, and answers nothing else. */
async function worldGiving(instructions: string | undefined): Promise<{ url: string; close(): void }> {
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (request.method !== "POST") return void response.writeHead(405).end();
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return void response.writeHead(202).end();
    const result = method === "initialize"
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" }, ...(instructions === undefined ? {} : { instructions }) }
      : undefined;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(result ? { jsonrpc: "2.0", id, result } : { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

test("the world's rules for storytellers are passed on exactly as the world gives them", async () => {
  const rules = "# For storytellers\n\n- Never name the *grue*.\n  - Not even in jest.\n\nSay 'the deep' for the lower cave.  \n";
  const world = await worldGiving(rules);
  try {
    assert.equal(await worldRules(world.url), rules);
  } finally {
    world.close();
  }
});

test("a world that gives no rules adds none, and one that can't be reached is told apart", async () => {
  const silent = await worldGiving(undefined);
  try {
    assert.equal(await worldRules(silent.url), null);
  } finally {
    silent.close();
  }
  const gone = await worldGiving(undefined);
  gone.close();
  assert.equal(await worldRules(gone.url), undefined);
});

test("a turn whose world can't be reached is told the rules could not be read, not given none", async () => {
  const gone = await worldGiving(undefined);
  gone.close();
  const unread = rulesInstructions(await worldRules(gone.url));
  assert.match(unread ?? "", /could not be read/);
  assert.equal(rulesInstructions(null), null);
  assert.equal(rulesInstructions("Never name the grue."), "The world's own rules for storytellers, as it gives them:\n\nNever name the grue.");
});
