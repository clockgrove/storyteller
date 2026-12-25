/** Turns the media desk's SVG into a PNG, since phones don't show SVG in a thread. */

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

import { initWasm, Resvg } from "@resvg/resvg-wasm";

/** Twice the desk's size is sharp on a phone. Larger drawings stop here. */
const SCALE = 2;
const LONGEST = 2048;

/** Servers have no fonts, and without one a picture loses its words. */
const FONT = "DejaVu Sans";

const require = createRequire(import.meta.url);
let ready: Promise<Uint8Array> | undefined;
const load = async () => {
  const [wasm, font] = await Promise.all([
    readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm")),
    readFile(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
  ]);
  await initWasm(wasm);
  return new Uint8Array(font);
};

export async function pngOf(svg: string): Promise<Uint8Array> {
  const font = await (ready ??= load());
  const drawn = (value: number) => new Resvg(svg, {
    fitTo: { mode: "zoom", value },
    font: { fontBuffers: [font], defaultFontFamily: FONT, sansSerifFamily: FONT, serifFamily: FONT, monospaceFamily: FONT },
  });
  let picture = drawn(1);
  const scale = Math.min(SCALE, LONGEST / Math.max(picture.width, picture.height));
  picture.free();
  picture = drawn(scale);
  const image = picture.render();
  try {
    return image.asPng();
  } finally {
    image.free();
    picture.free();
  }
}
