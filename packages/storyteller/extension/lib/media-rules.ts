import type { Shows } from "./card.ts";

/** What the storyteller is told about pictures and sound. It never sees them, so it must not speak as if it had. */
export function mediaRules({ pictures, sound }: Shows): string {
  const what = [...(pictures ? ["pictures"] : []), ...(sound ? ["sound"] : [])].join(" and ");
  return [
    `The world's ${what} can go out with your replies in this app. The app sends them on its own, and you never see or hear them.`,
    "- Your words still tell everything, as if nothing else came. They may be off, late or missing.",
    "- Never describe, promise or point to a picture or a clip, except as a tool's answer says.",
    "- When they ask for pictures or sound to stop, come back or play, in any words, use `pictures_and_sound`. It takes no turn in the world.",
  ].join("\n");
}
