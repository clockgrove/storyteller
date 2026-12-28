import { defineSandbox } from "eve/sandbox";
import { VercelSandbox } from "eve/sandbox/vercel";

// Every eve agent names a sandbox. This one has no tool that opens it, so it never runs.
export const environment = VercelSandbox.environment();
export default defineSandbox(() => environment.open());
