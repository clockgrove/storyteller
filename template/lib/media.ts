import { deliver, ticketIn, type Hands } from "@clockgrove/storyteller/media";
import { waitUntil } from "@vercel/functions";

import { inviteEvents, textingEvents } from "./invite.ts";

type InviteEvent = Parameters<(typeof inviteEvents)["call.settled"]>;
interface Settled {
  readonly data: { readonly callId: string; readonly output?: unknown };
}
interface Completed {
  readonly data: { readonly kind?: string; readonly phase?: string; readonly value?: unknown };
}
interface Place<C> {
  readonly channel: InviteEvent[1]["channel"] & { state: { media?: unknown } } & C;
  readonly view: InviteEvent[1]["view"];
  readonly session: { readonly turn: { readonly id: string } };
}

/**
 * A texting channel's `events` when it can send pictures, voice messages or reactions, in place of `textingEvents`.
 * `handsFor` says how. Give the channel's card `media` too.
 */
export const mediaEvents = <C>(handsFor: (channel: Place<C>["channel"]) => Hands) => ({
  ...textingEvents,
  /** The storyteller's tools say what is to be sent, and the reply comes in a later step. */
  async "call.settled"(event: Settled, ctx: Place<C>) {
    await inviteEvents["call.settled"](event, ctx);
    const ticket = ticketIn(event.data.output);
    if (ticket) ctx.channel.state.media = { turn: ctx.session.turn.id, ticket };
  },
  async "content.completed"({ data }: Completed, { channel, session }: Place<C>) {
    if (data.kind !== "text" || data.phase !== "reply" || typeof data.value !== "string" || !data.value) return;
    const kept = channel.state.media as { turn: string; ticket: string } | undefined;
    delete channel.state.media;
    const ticket = kept?.turn === session.turn.id ? kept.ticket : null;
    // A painting can take a minute and a half and a clip three, so neither holds up the player's next message.
    await deliver({ text: data.value, ticket, secret: process.env.STORYTELLER_SECRET }, handsFor(channel), waitUntil);
  },
});
