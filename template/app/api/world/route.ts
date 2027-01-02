import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import { access } from "../../../lib/access.ts";
import { WORLD } from "../../../lib/world.ts";
import { welcome } from "../../welcome.ts";

function short(text: string | undefined, limit: number) {
  const value = text?.trim();
  return value && value.length <= limit && !/[\r\n]/.test(value) ? value : undefined;
}

function introduction(text?: string) {
  if (!text) return;
  const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text);
  return short(Array.from(sentences, part => part.segment).slice(0, 2).join(""), 240);
}

async function discover() {
  const client = new Client({ name: "storyteller", version: "0.1.0" }, { versionNegotiation: { mode: "auto" } });
  try {
    const transport = new StreamableHTTPClientTransport(new URL(WORLD), {
      requestInit: { redirect: "error", signal: AbortSignal.timeout(5000) },
      reconnectionOptions: { initialReconnectionDelay: 0, maxReconnectionDelay: 0, reconnectionDelayGrowFactor: 1, maxRetries: 0 },
    });
    await client.connect(transport, { timeout: 5000 });
    const info = client.getServerVersion();
    // Clockgrove identifies its MCP service, not the world. Never print narrator instructions.
    const service = /^clockgrove(?:-world(?:-guest)?|-player)?$/i.test(info?.name ?? "");
    const rules = client.getInstructions() ?? "";
    const name = short(info?.title, 80) ?? short(rules.match(/^World(?: name)?:[ \t]*(.+)$/im)?.[1], 80)
      ?? (service ? undefined : short(info?.name, 80));
    const purpose = introduction(info?.description) ?? introduction(rules.match(/^Purpose:[ \t]*(.+)$/im)?.[1]);
    return { name: name ?? welcome.name, purpose: purpose ?? welcome.purpose };
  } finally {
    await client.close();
  }
}

export async function GET(request: Request) {
  if (access(request.headers.get("cookie")) !== "in") return new Response(null, { status: 404 });
  return Response.json(await discover().catch(() => welcome), { headers: { "cache-control": "private, no-store" } });
}
