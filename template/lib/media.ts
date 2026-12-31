import { deliver, noticeIn, ticketIn, type Hands } from "@clockgrove/storyteller/media";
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
 * A texting channel's `events` when it can send pictures, voice messages or reactions, or take players' files, in place
 * of `textingEvents`. `handsFor` says how. Give the channel's card `media` too, and `files` where it takes them.
 */
export const mediaEvents = <C>(handsFor: (channel: Place<C>["channel"]) => Hands) => ({
  ...textingEvents,
  /** The storyteller's tools say what is to be sent, and the reply comes in a later step. */
  async "call.settled"(event: Settled, ctx: Place<C>) {
    await inviteEvents["call.settled"](event, ctx);
    // Who will see a photo or recording, in the world's own words. It goes out before the reply that asks for a yes.
    const notice = noticeIn(event.data.output);
    if (notice) await ctx.channel.thread?.post(notice);
    const ticket = ticketIn(event.data.output);
    if (ticket) ctx.channel.state.media = { turn: ctx.session.turn.id, ticket };
  },
  async "content.completed"({ data }: Completed, { channel, session }: Place<C>) {
    if (data.kind !== "text" || data.phase !== "reply" || typeof data.value !== "string" || !data.value) return;
    const kept = channel.state.media as { turn: string; ticket: string } | undefined;
    delete channel.state.media;
    const ticket = kept?.turn === session.turn.id ? kept.ticket : null;
    // A painting can take a minute and a half and a clip or a file's check three, so none holds up the player's next message.
    await deliver({ text: data.value, ticket, secret: process.env.STORYTELLER_SECRET }, handsFor(channel), waitUntil);
  },
});
