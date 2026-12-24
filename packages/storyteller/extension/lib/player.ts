/** Who wrote a message, as eve recorded it. The model never names a player: tools read it from their context. */

import { createHmac } from "node:crypto";

/** How sure the channel is of the sender: signed by the provider, a developer's own machine, or neither. */
export type Sure = "checked" | "device" | "unchecked";

export interface Player {
  /** The channel's authenticator, such as `slack-webhook` or `linq-message`. */
  readonly channel: string;
  /** The sender that channel checked. Can be a phone number, so it is never shown, logged or used as a key. */
  readonly sender: string;
  readonly sure: Sure;
}

/** The part of eve's `SessionAuthContext` a player is made of. */
export interface Sender {
  readonly authenticator: string;
  readonly principalId: string;
}

/** Authenticators whose sender the provider signed: a webhook signature, a token or the template's signed cookie. */
const CHECKED = new Set([
  "access-code", "slack-webhook", "linq-message", "twilio-webhook", "photon-imessage", "telegram-webhook",
  "discord-interaction", "teams-activity", "oidc", "jwt-ecdsa", "jwt-hmac", "http-basic",
]);

/** Plays for a message whose sender eve did not record, so a lone player without channel auth can still play. */
export const NOBODY: Player = { channel: "none", sender: "", sure: "unchecked" };

/** The player eve recorded as the sender of the message being answered. */
export function playerOf(sender: Sender | null | undefined): Player {
  if (!sender?.principalId) return NOBODY;
  const sure: Sure = CHECKED.has(sender.authenticator) ? "checked" : sender.authenticator === "local-dev" ? "device" : "unchecked";
  return { channel: sender.authenticator, sender: sender.principalId, sure };
}

/** Whether two records name the same player. */
export const same = (a: Sender, b: Sender) => a.authenticator === b.authenticator && a.principalId === b.principalId;

/** What a player is saved under: a keyed hash that says nothing about who they are. */
export function seatOf(player: Player, secret: string): string {
  return createHmac("sha256", secret).update(`${player.channel}\n${player.sender}`).digest("base64url").slice(0, 22);
}
