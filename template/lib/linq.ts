import type { Hands } from "@clockgrove/storyteller/media";
import { LinqAPIV3 } from "@linqapp/sdk";
import type { LinqChannelCredentials } from "eve/channels/linq";

import { mediaEvents } from "./media.ts";

type Message = string | { raw: string; files: { data: Buffer; filename: string; mimeType: string }[] };
/** The part of eve's Linq channel used here. */
export interface LinqPlace {
  readonly thread: {
    readonly id: string;
    readonly adapter: {
      decodeThreadId(id: string): unknown;
      addReaction(thread: string, message: string, emoji: string): Promise<unknown>;
    };
    post(message: Message): Promise<unknown>;
  } | null;
  readonly state: { readonly latestMessageId?: string };
}

/** Uploads a clip and sends it as a voice memo, which eve's channel has no call for. */
async function sendVoice(linq: LinqAPIV3, chat: string, { bytes, type, name }: Parameters<NonNullable<Hands["voice"]>>[0]) {
  const { attachment_id, upload_url, required_headers } = await linq.attachments.create({
    filename: name, content_type: type as "audio/mpeg", size_bytes: bytes.byteLength,
  });
  const { ok, status } = await fetch(upload_url, { method: "PUT", headers: required_headers, body: Buffer.from(bytes) });
  if (!ok) throw new Error(`Linq's upload answered ${status}.`);
  await linq.chats.sendVoicememo(chat, { attachment_id });
}

/** Pictures in the same message as the words, voice memos, and a tapback on the player's own message. iMessage takes no alt text. */
export function linqHands({ apiKey }: LinqChannelCredentials, { thread, state }: LinqPlace): Hands {
  return {
    post: async (text, picture) => thread?.post(picture
      ? { raw: text, files: [{ data: Buffer.from(picture.bytes), filename: picture.name, mimeType: picture.type }] }
      : text),
    async voice(clip) {
      if (!thread) return;
      const linq = new LinqAPIV3({ apiKey: typeof apiKey === "function" ? await apiKey() : apiKey ?? process.env.LINQ_API_KEY });
      await sendVoice(linq, (thread.adapter.decodeThreadId(thread.id) as { chatId: string }).chatId, clip);
    },
    react: async () => thread && state.latestMessageId && thread.adapter.addReaction(thread.id, state.latestMessageId, "thumbs_up"),
  };
}

/** The `events` for `linqChannel`, given the same credentials. */
export const linqEvents = (credentials: LinqChannelCredentials) => mediaEvents<LinqPlace>((channel) => linqHands(credentials, channel));
