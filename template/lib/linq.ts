import type { Hands } from "@clockgrove/storyteller/media";
import { LinqAPIV3 } from "@linqapp/sdk";
import type { LinqChannelCredentials } from "eve/channels/linq";

import type { Arrived } from "./files.ts";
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

/** The part of an inbound message used here. */
interface Inbound {
  text: string;
  attachments: unknown[];
  readonly raw: unknown;
}

/**
 * Takes the files off a message, so that the model never gets them, and leaves its words. Linq's adapter puts each
 * file's name among the words, and those go too. Call it first thing in `onMessage`.
 */
export function takeFiles(message: Inbound): Arrived[] {
  if (message.attachments.length === 0) return [];
  const parts = (message.raw as { parts?: (Record<string, unknown> & { type: string })[] }).parts ?? [];
  const media = parts.filter(({ type }) => type === "media");
  // A file Linq didn't describe is still one that came.
  const files = media.length > 0 ? media : message.attachments.map((): Record<string, unknown> => ({}));
  message.attachments = [];
  message.text = parts.flatMap(({ type, value }) => ((type === "text" || type === "link") && typeof value === "string" ? [value] : [])).join("\n").trim();
  return files.map(({ id, mime_type, filename, size_bytes }) => ({ ref: String(id ?? ""), type: String(mime_type ?? ""), name: String(filename ?? ""), size: Number(size_bytes) || 0 }));
}

/** Uploads a clip and sends it as a voice memo, which eve's channel has no call for. */
async function sendVoice(linq: LinqAPIV3, chat: string, { bytes, type, name }: Parameters<NonNullable<Hands["voice"]>>[0]) {
  const { attachment_id, upload_url, required_headers } = await linq.attachments.create({
    // Linq's name for the kind of file iPhone recordings are.
    filename: name, content_type: type === "audio/mp4" ? "audio/x-m4a" : (type as "audio/mpeg"), size_bytes: bytes.byteLength,
  });
  const { ok, status } = await fetch(upload_url, { method: "PUT", headers: required_headers, body: Buffer.from(bytes) });
  if (!ok) throw new Error(`Linq's upload answered ${status}.`);
  await linq.chats.sendVoicememo(chat, { attachment_id });
}

/**
 * Pictures in the same message as the words, voice memos, a tapback on the player's own message, and the files players
 * send. iMessage takes no alt text.
 */
export function linqHands({ apiKey }: LinqChannelCredentials, { thread, state }: LinqPlace): Hands {
  const api = async () => new LinqAPIV3({ apiKey: typeof apiKey === "function" ? await apiKey() : apiKey ?? process.env.LINQ_API_KEY });
  return {
    post: async (text, picture) => thread?.post(picture
      ? { raw: text, files: [{ data: Buffer.from(picture.bytes), filename: picture.name, mimeType: picture.type }] }
      : text),
    async voice(clip) {
      if (!thread) return;
      await sendVoice(await api(), (thread.adapter.decodeThreadId(thread.id) as { chatId: string }).chatId, clip);
      if (clip.transcript) {
        const filename = clip.name.replace(/\.[^.]+$/, "") + "-transcript.txt";
        await thread.post({ raw: "", files: [{ data: Buffer.from(clip.transcript), filename, mimeType: "text/plain" }] });
      }
    },
    react: async () => thread && state.latestMessageId && thread.adapter.addReaction(thread.id, state.latestMessageId, "thumbs_up"),
    files: {
      async open(ref) {
        // The link in the message runs out in an hour, and a yes can take longer, so this asks for a new one.
        const { download_url } = await (await api()).attachments.retrieve(ref);
        if (!download_url) throw new Error("Linq gave no link to the file.");
        const response = await fetch(download_url, { signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new Error(`Linq's download answered ${response.status}.`);
        return new Uint8Array(await response.arrayBuffer());
      },
      forget: async (ref) => (await api()).attachments.delete(ref),
    },
  };
}

/** The `events` for `linqChannel`, given the same credentials. */
export const linqEvents = (credentials: LinqChannelCredentials) => mediaEvents<LinqPlace>((channel) => linqHands(credentials, channel));
