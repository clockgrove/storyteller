import { defineSandbox } from "eve/sandbox";
import { VercelSandbox } from "eve/sandbox/vercel";

import { REGION } from "../lib/region.ts";

// Every eve agent names a sandbox. This one has no tool that opens it, so it never runs.
// Were it opened, it would start in the same region as the functions, next to the world.
export const environment = VercelSandbox.environment({ region: REGION });
export default defineSandbox(() => environment.open());
