/** Prepared parts for the world's visitor turn route. */
import type { Json } from "../extension/lib/world.ts";

export const PAINTING = "a painting";
export const PLACE = "ten seconds of the place";
export const TURN = "a turn with voices";
export const forms = ["pictures", "painting", "sound", "radio"];

/** What the world answers when a painting failed its check. */
export const UNPAINTED = [{ type: "text", text: "Painting unavailable. The world couldn't verify the result." }];

export function prepared(form: string, answer: Json) {
  const place = (answer.look as Json).name;
  const text = (text: string) => ({ type: "text", text });
  const part = (mimeType: string, bytes: string) => ({
    type: mimeType.split("/")[0], mimeType, data: Buffer.from(bytes).toString("base64"),
  });
  switch (form) {
    case "pictures": return [text(`A drawing of the ${place}.`), part("image/png", "picture")];
    case "painting": return [text(`Made by AI. A painting of the ${place}.`), part("image/jpeg", PAINTING)];
    case "sound": return [text(`Wind in the ${place}.`), part("audio/mpeg", PLACE)];
    case "radio": return [text(`Made by AI. Ann: Mind the step in the ${place}.`), part("audio/mpeg", TURN)];
    default: return [];
  }
}
