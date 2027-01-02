import { invitationIn } from "../lib/invitation.ts";

interface Part {
  readonly type: string;
  readonly text?: unknown;
  readonly name?: unknown;
  readonly output?: unknown;
}

/**
 * What the page shows of a message: its words, and an invitation as a message of its own before them, to copy
 * and forward. Nothing else of a tool call is shown, since those carry the world's ids.
 */
export function paragraphs(parts: readonly Part[]): string[] {
  const invitations = parts.flatMap((part) => (part.type === "tool" ? (invitationIn(part) ?? []) : []));
  const words = parts.map((part) => (part.type === "text" && typeof part.text === "string" ? part.text : "")).join("").trim();
  return [...invitations, ...(words ? [words] : [])];
}
