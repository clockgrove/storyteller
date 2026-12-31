import { FILES_ATTRIBUTE, kindOf, sealFiles, takesFiles, type Upload } from "@clockgrove/storyteller/media";

import { screen } from "./screen.ts";
import { WORLD } from "./world.ts";

/** A file as the messaging service names it. The file itself stays there. */
export interface Arrived {
  /** The service's id for it. */
  ref: string;
  /** Such as `image/jpeg`. */
  type: string;
  name: string;
  size: number;
}

export const OTHER_FILES = "I can take photos and voice memos here, and no other files, so I didn't look at that. Send it again without them, or tell me in words what you'd like to do.";

const stem = (name: string) => name.replace(/\.[^.]*$/, "").toLowerCase();

/** A Live Photo is a photo and a short film of the same name. The photo is what counts. */
const withoutLiveFilms = (files: readonly Arrived[]) =>
  files.filter(({ type, name }) => !type.startsWith("video/") || !files.some((other) => other.type.startsWith("image/") && stem(other.name) === stem(name)));

/** What tells the storyteller that a file came. It never gets the file. */
function noteOf(files: readonly Upload[]): string {
  const kinds = (["photo", "sound"] as const).flatMap((kind) => {
    const count = files.filter((file) => file.kind === kind).length;
    const name = kind === "photo" ? "photo" : "voice memo";
    return count === 0 ? [] : [count === 1 ? `a ${name}` : `${count} ${name}s`];
  });
  return `[They sent ${kinds.join(" and ")} with this message.]`;
}

/**
 * Screens a message whose files were taken off it, before any model or saved chat sees it: why it goes no further
 * (`stopped`), or its words and `auth` to go on with.
 */
export async function screenWithFiles<Auth extends { attributes: Readonly<Record<string, string | readonly string[]>> }>(
  auth: Auth, text: string, arrived: readonly Arrived[], card: { files?: boolean; [key: string]: unknown },
): Promise<{ stopped: string } | { stopped: null; text: string; auth: Auth }> {
  const secret = process.env.STORYTELLER_SECRET || undefined;
  const incoming = card.files === true && arrived.length > 0;
  if (incoming && (!secret || secret.length < 16)) {
    console.warn("Set STORYTELLER_SECRET to at least 16 characters to receive photos and voice memos. Play continues in words.");
  }
  const taking = incoming && secret !== undefined && secret.length >= 16 && await takesFiles(WORLD);
  if (taking === undefined) return { stopped: "I couldn’t reach the world to check whether it takes files. Please send your message again in a minute." };
  const stopped = screen(text, taking ? 0 : arrived.length);
  if (stopped) return { stopped };
  if (!taking) return { stopped: null, text, auth };
  const files: Upload[] = [];
  for (const { ref, type, size } of withoutLiveFilms(arrived)) {
    const kind = kindOf(type);
    if (!kind || !ref) return { stopped: type.startsWith("video/") ? "I can’t take videos. Send a still photo or a voice memo instead." : OTHER_FILES };
    files.push({ ref, kind, size });
  }
  return {
    stopped: null, text: [text, noteOf(files)].filter(Boolean).join("\n\n"),
    auth: { ...auth, attributes: { ...auth.attributes, [FILES_ATTRIBUTE]: sealFiles(files, secret) } },
  };
}
