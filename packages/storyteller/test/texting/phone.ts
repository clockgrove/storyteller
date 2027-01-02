// A texting channel for eve.test.ts, with the same door, events and card as the one the template's guide gives for
// Linq, but no provider: a message arrives by POST, and what the storyteller sends goes to a file.
import { appendFileSync, readFileSync } from "node:fs";

import { defineChannel, POST } from "eve/channels";

import { atTheDoor, SPENT } from "../../lib/door.ts";
import { screenWithFiles } from "../../lib/files.ts";
import { mediaEvents } from "../../lib/media.ts";

export const card = {
  write: { length: "Short.", first: "Short.", format: "Plain text." },
  pace: "Quick.", turn: "One message.", shows: "Text only.", group: false, privateHelp: true, who: "sure" as const,
  invites: { to: "+1 555 010 0199", door: true },
  media: { pictures: true, sound: true }, files: true,
};

const send = (to: string, text: string, more: object = {}) => appendFileSync(`${process.env.TRACES}/sent.jsonl`, `${JSON.stringify({ to, text, ...more })}\n`);
const start = (bytes: Uint8Array) => Buffer.from(bytes.slice(0, 24)).toString("latin1");

export default defineChannel({
  turnPolicy: "queue",
  state: { phone: "" } as { phone: string; media?: unknown },
  context: (state: { phone: string; media?: unknown }) => ({ state, thread: { isDM: true, post: async (text: string) => send(state.phone, text) } }),
  routes: [
    POST("/eve/v1/phone", async (request, { from }) => {
      const { phone, text, files = [] } = await request.json();
      const auth = { authenticator: "linq-message", principalId: `linq:${phone}`, principalType: "user", attributes: {} };
      const answer = await atTheDoor(auth, phone, text);
      if (answer === "in") {
        const screened = await screenWithFiles(auth, text, files, card);
        if (screened.stopped !== null) send(phone, screened.stopped);
        else await from(phone).send(screened.text, { auth: screened.auth, state: { phone } });
      }
      if (answer === "spent") send(phone, SPENT);
      return Response.json({ answer });
    }),
  ],
  events: mediaEvents<{ state: { phone: string } }>(({ state: { phone } }) => ({
    post: async (text, picture) => send(phone, text, picture && { picture: { alt: picture.alt, type: picture.type, start: start(picture.bytes) } }),
    voice: async ({ bytes }) => send(phone, "", { voice: start(bytes) }),
    react: async () => send(phone, "", { reaction: true }),
    files: {
      open: async (ref) => readFileSync(`${process.env.TRACES}/${ref}`),
      forget: async (ref) => appendFileSync(`${process.env.TRACES}/deleted.jsonl`, `${JSON.stringify(ref)}\n`),
    },
  })),
});
