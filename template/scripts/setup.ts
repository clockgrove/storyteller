// Puts the storyteller in the same Vercel region as its world: npm run setup [-- --region <code>] [world address]
import { readFile, writeFile } from "node:fs/promises";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

import { isRegion, REGIONS, regionFromVercelId, regionOf, withRegion } from "../lib/region.ts";

const CAVE = "https://cave.clockgrove.dev/mcp";
const file = new URL("../vercel.json", import.meta.url);

const { values, positionals } = parseArgs({ options: { region: { type: "string" } }, allowPositionals: true });
const world = positionals[0] ?? process.env.WORLD_URL ?? (await fromEnvFile()) ?? CAVE;
const text = await readFile(file, "utf8").catch(() => "");
const now = regionOf(text.trim() ? JSON.parse(text) : {});

let region = values.region;
if (region === undefined) {
  region = await workOut(world);
  if (region) console.log(`Your world ${world} runs in ${region}, ${REGIONS[region]}.`);
  else region = await ask(world, now);
}
if (!isRegion(region)) {
  console.error(`${region} is not a Vercel region. Choose one of: ${Object.keys(REGIONS).join(", ")}.`);
  process.exit(1);
}

await writeFile(file, withRegion(text, region));
console.log(`The storyteller will run in ${region}, ${REGIONS[region]}${region === now ? ", as before" : ` (was ${now})`}.`);
console.log("Storage that eve's setup creates, such as `npx eve add memory/file`, goes in the same region.");
console.log("Commit vercel.json and deploy again for it to take effect.");

/** WORLD_URL from .env.local, where `npx eve link` and the guide keep it. */
async function fromEnvFile(): Promise<string | undefined> {
  const env = await readFile(new URL("../.env.local", import.meta.url), "utf8").catch(() => "");
  const line = env.split("\n").find((l) => l.startsWith("WORLD_URL="));
  return line?.slice("WORLD_URL=".length).trim().replace(/^["']|["']$/g, "") || undefined;
}

/** The region a world on Vercel answers from, or nothing for a world hosted elsewhere or out of reach. */
async function workOut(url: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(10_000) });
    return regionFromVercelId(response.headers.get("x-vercel-id"));
  } catch {
    return undefined;
  }
}

async function ask(url: string, current: string): Promise<string> {
  if (!stdin.isTTY) {
    console.error(`Can't tell where ${url} runs. Run again with --region <code>, one of: ${Object.keys(REGIONS).join(", ")}.`);
    process.exit(1);
  }
  console.log(`Can't tell where ${url} runs. Pick the Vercel region nearest to it:`);
  for (const [code, place] of Object.entries(REGIONS)) console.log(`  ${code}  ${place}`);
  const prompt = createInterface({ input: stdin, output: stdout });
  const answer = (await prompt.question(`Region [${current}]: `)).trim().toLowerCase();
  prompt.close();
  return answer || current;
}
