import { deliveryFor, helpFor } from "@clockgrove/storyteller/media";

import { playerFrom } from "../../../lib/access.ts";
import { LIVE } from "../../../lib/world.ts";

export const maxDuration = 240;

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store", "Content-Type": "application/x-ndjson" };
  const denied = () => new Response(null, { status: 404, headers });
  const player = playerFrom(request.headers.get("cookie"));
  if (!player && process.env.NODE_ENV !== "development") return denied();
  const sender = player
    ? { authenticator: "access-code", principalId: player }
    : { authenticator: "local-dev", principalId: "local-dev" };
  const body = await request.json().catch(() => null);
  if (typeof body?.ticket !== "string" || typeof body.sessionId !== "string") return denied();
  if (body.help === true) {
    const words = helpFor(body.ticket, process.env.STORYTELLER_SECRET, sender, body.sessionId);
    return words ? Response.json(words, { headers: { "Cache-Control": "private, no-store" } }) : denied();
  }
  const deliver = deliveryFor(body.ticket, process.env.STORYTELLER_SECRET ?? "", sender, body.sessionId, LIVE);
  if (!deliver) return denied();

  // Each line is complete on its own. A radio play can arrive minutes after a drawing.
  const stream = new ReadableStream({
    async start(controller) {
      const write = (words: string, file?: { bytes: Uint8Array; type: string; caption?: string; conditions?: string }) => {
        if (!file && !words) return;
        const data = file && Buffer.from(file.bytes).toString("base64");
        controller.enqueue(Buffer.from(JSON.stringify({ words, type: file?.type, data, caption: file?.caption, conditions: file?.conditions }) + "\n"));
      };
      await deliver({
        post: async (text, picture) => write(picture?.alt ?? text, picture),
        voice: async clip => write(clip.transcript, clip),
      });
      controller.close();
    },
  });
  return new Response(stream, { headers });
}
