/**
 * The invitation in a finished tool call, for a player to forward, or null for any other call. It goes by the tool's
 * name: a channel can't import the storyteller's tools, since the storyteller's mount imports the channel's card.
 */
export function invitationIn(tool: { readonly name?: unknown; readonly output?: unknown } | undefined): string | null {
  const { name, output } = tool ?? {};
  if (typeof name !== "string" || !name.endsWith("__invite") || typeof output !== "object" || output === null) return null;
  return "forward" in output && typeof output.forward === "string" ? output.forward : null;
}
