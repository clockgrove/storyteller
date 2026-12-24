import vercel from "../vercel.json" with { type: "json" };

/** Vercel's function regions, by code, with where each one is. */
export const REGIONS: Record<string, string> = {
  arn1: "Stockholm, Sweden",
  bom1: "Mumbai, India",
  cdg1: "Paris, France",
  cle1: "Cleveland, Ohio, USA",
  cpt1: "Cape Town, South Africa",
  dub1: "Dublin, Ireland",
  dxb1: "Dubai, UAE",
  fra1: "Frankfurt, Germany",
  gru1: "São Paulo, Brazil",
  hkg1: "Hong Kong",
  hnd1: "Tokyo, Japan",
  iad1: "Washington, D.C. (Virginia), USA",
  icn1: "Seoul, South Korea",
  kix1: "Osaka, Japan",
  lhr1: "London, UK",
  pdx1: "Portland (Oregon), USA",
  sfo1: "San Francisco, USA",
  sin1: "Singapore",
  syd1: "Sydney, Australia",
  yul1: "Montréal, Canada",
};

/** Vercel's region when a project names none. */
export const DEFAULT_REGION = "iad1";

export function isRegion(code: string): boolean {
  return Object.hasOwn(REGIONS, code);
}

/**
 * The region a function on Vercel answered from, read from the response's `x-vercel-id`.
 * A function's answer reads `<edge>::<function region>::<id>`; a cached or static one has no function part.
 */
export function regionFromVercelId(header: string | null): string | undefined {
  const parts = (header ?? "").split("::");
  if (parts.length < 3) return undefined;
  const code = parts[1]!.trim();
  return isRegion(code) ? code : undefined;
}

/** The first function region in a `vercel.json`, or Vercel's default. */
export function regionOf(config: { regions?: string[] }): string {
  return config.regions?.[0] ?? DEFAULT_REGION;
}

/** `vercel.json`'s text with its function region set to `region`, every other setting kept. */
export function withRegion(text: string, region: string): string {
  if (!isRegion(region)) throw new Error(`${region} is not a Vercel region.`);
  const config = text.trim() ? JSON.parse(text) : {};
  if (typeof config !== "object" || config === null || Array.isArray(config)) {
    throw new Error("vercel.json must hold a JSON object.");
  }
  return `${JSON.stringify({ ...config, regions: [region] }, null, 2)}\n`;
}

/** Where this storyteller's functions run, and where it creates anything it keeps: the region in `vercel.json`. */
export const REGION: string = regionOf(vercel);
