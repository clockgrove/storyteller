import isCreditCard from "validator/lib/isCreditCard.js";

/** Why a text must not reach the storyteller, or null. Runs before any model or saved chat sees it. */
export function screen(text: string, attachments: number): string | null {
  if (attachments > 0) return "I can't take photos, recordings or files yet, so I didn't look at that. Tell me in words what you'd like to do.";
  if (hasCardNumber(text)) {
    return "I didn't pass that on: it looks like a card number. It's still in this chat and with the messaging service, so you may want to delete it.";
  }
  return null;
}

/** A card number is exact: 13 to 19 digits, an issuer's range and a checksum. */
function hasCardNumber(text: string): boolean {
  return (text.match(/\d(?:[ -]?\d){12,18}/g) ?? []).some((digits) => isCreditCard(digits.replace(/[ -]/g, "")));
}
