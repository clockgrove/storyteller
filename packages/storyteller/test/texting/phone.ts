// A texting channel for eve.test.ts, with the same door, events and card as the one the template's guide gives for
// Linq, but no provider: a message arrives by POST, and what the storyteller sends goes to a file.
import { appendFileSync } from "node:fs";

import { defineChannel, POST } from "eve/channels";

import { atTheDoor, SPENT } from "../../lib/door.ts";
import { textingEvents } from "../../lib/invite.ts";

export const card = {
  write: { length: "Short.", first: "Short.", format: "Plain text." },
  pace: "Quick.", turn: "One message.", shows: "Text only.", group: false, who: "sure" as const,
  invites: { to: "+1 555 010 0199", door: true },
};

const send = (to: string, text: string) => appendFileSync(`${process.env.TRACES}/sent.jsonl`, `${JSON.stringify({ to, text })}\n`);

export default defineChannel({
  turnPolicy: "queue",
  state: { phone: "" },
  context: (state: { phone: string }) => ({ thread: { post: async (text: string) => send(state.phone, text) } }),
  routes: [
    POST("/eve/v1/phone", async (request, { from }) => {
      const { phone, text } = await request.json();
      const auth = { authenticator: "linq-message", principalId: `linq:${phone}`, principalType: "user", attributes: {} };
      const answer = await atTheDoor(auth, phone, text);
      if (answer === "in") await from(phone).send(text, { auth, state: { phone } });
      if (answer === "spent") send(phone, SPENT);
      return Response.json({ answer });
    }),
  ],
  events: {
    ...textingEvents,
    async "content.completed"({ data }, { channel }) {
      if (data.phase === "reply") await channel.thread.post(String(data.value));
    },
  },
});
