// Preloaded only for units. Check the resolved module so indirect imports count too.
import { registerHooks, syncBuiltinESMExports } from "node:module";
import childProcess from "node:child_process";

function reject(resource) {
  process.exitCode = 1;
  throw new Error(`Unit test uses ${resource}. Rename the test to *.long.test.ts (or *.long.test.mjs).`);
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^(node:sqlite|better-sqlite3|sqlite3|pg|postgres|playwright(-core)?|@playwright\/test|puppeteer(-core)?|selenium-webdriver)(\/|$)/.test(specifier))
      reject(specifier);
    const resolved = nextResolve(specifier, context);
    if (/\/(local-world|eve-app)\.ts([?#]|$)/.test(resolved.url)) reject(specifier);
    return resolved;
  },
});

// Also catch tests launching a service directly, without a helper or driver.
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  childProcess[name] = new Proxy(childProcess[name], {
    apply(target, self, params) {
      const [command, args] = params;
      const line = [command, ...(Array.isArray(args) ? args : [])].join(" ");
      const service = /(?:^|[\s/])(initdb|pg_ctl|postgres|sqlite3|chromium|chrome|google-chrome|firefox|playwright|puppeteer)(?:\s|$)/;
      const match = line.match(service) ?? line.match(/\b(eve(?:\.js)?|world)\s+dev\b/);
      if (match) reject(match[1]);
      return Reflect.apply(target, self, params);
    },
  });
}
syncBuiltinESMExports();
