import type { Sender } from "./player.ts";
import { seal, unseal } from "./seal.ts";

export const guidance = "Crisis help has already been given privately. Answer the person kindly. Do not repeat, replace or contradict the help, or turn it into a scene or an obstacle.";

// Bind to Eve's authenticated sender and conversation, independently of media
// preferences. Even without a store secret the browser has a random player id.
function key(secret: string | undefined, sender: Sender | null, session: string) {
  // The extension drops short secrets when it disables an unprotected store.
  const configured = secret && secret.length >= 16 ? secret : "";
  return "referral:" + JSON.stringify([configured, sender?.authenticator, sender?.principalId, session]);
}

export function sealHelp(words: string, sender: Sender | null, session: string, secret?: string) {
  return seal(words, key(secret, sender, session));
}

export function helpFor(ticket: string, secret: string | undefined, sender: Sender | null, session: string) {
  return unseal(ticket, key(secret, sender, session));
}
