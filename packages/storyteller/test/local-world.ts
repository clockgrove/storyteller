import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const engine = import.meta.resolve("clockgrove/clockgrove");

function pack(directory: string, race: boolean, media: boolean, automatic: boolean) {
  // Reuse the released lighthouse and its seed. Only the clock and visitor rules differ.
  cpSync(new URL("../examples/fixture/", engine), directory, { recursive: true });
  const manifestPath = join(directory, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  function policy(name: string, changes: object) {
    const path = "policies/" + name + ".json";
    const file = join(directory, "resources", path);
    const policy = JSON.parse(readFileSync(file, "utf8"));
    if (race && name === "visitors") {
      const hall = policy.spaces.find((space: { id: string }) => space.id === "beacon.hall");
      hall.description += " A locked door bears three coloured dials. Which one opens it?";
      hall.exits.push({ name: "turn the amber dial", to: "beacon.tower" });
    }
    if (media && name === "visitors") {
      policy.entities.find((entry: { id: string }) => entry.id === "beacon.larder").media = {
        kind: "film", description: "The ship rounds the cape.",
      };
    }
    const content = JSON.stringify({ ...policy, ...changes });
    writeFileSync(file, content);
    manifest.policies.find((p: { path: string }) => p.path === path).sha256 = createHash("sha256").update(content).digest("hex");
  }
  policy("clock", { time: "play" });
  policy("visitors", {
    sharedGuests: true,
    ...(media && {
      mobility: {
        archetypes: [], acceptsGifts: [],
        bindings: [{ policyId: "carry", policyVersion: "v1", scopeType: "world", scopeId: manifest.id, rules: { drop: "allow", moveWithinSpace: "allow" } }],
      },
      allowedMedia: ["picture", "ambient_sound", "voice"], guestMedia: ["picture", "ambient_sound", "voice"],
      bringing: {
        level: "full",
        photograph: { becomes: "photograph", needsLight: false, perVisitor: 5, worldTotal: 10 },
        recording: { becomes: "tape", needsPlayer: false, perVisitor: 5, worldTotal: 10 },
      },
    }),
    games: [{
      id: "race", name: "Race", about: "Race to the gallery.",
      players: { min: automatic ? 1 : 2, max: 2 }, start: { on: automatic ? "world" : "players" },
      endings: [{
        id: "lit", name: "Lit", how: race ? "Reach the gallery." : "Climb the tower.", says: "Lit!",
        when: { is: "player-in", space: race ? "beacon.upper" : "beacon.tower" }, result: "win",
      }],
      turns: race || automatic ? undefined : {
        acts: ["move"], pieces: ["beacon.lamp"], leaveOnExit: false,
        phases: [{
          id: "sail", rule: "sealed", from: "everyone", conflicts: "none", missing: "hold",
          lengthMs: 3600000, advance: false, deadlineMs: 1800000, remindMs: 60000,
          orders: { most: 1, kinds: ["move"] },
        }],
      },
    }],
  });
  writeFileSync(manifestPath, JSON.stringify(manifest));
  return directory;
}

/** Substitute only the provider. World dev still prepares the radio script, queues it and serves the clip. */
function localFactory(directory: string) {
  const { clockgroveRevision, clockgroveMediaVersion: version } = JSON.parse(readFileSync(new URL("../package.json", engine), "utf8"));
  const name = "@clockgrove/media-factory";
  const folder = join(directory, "node_modules", name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version, clockgroveRevision }));
  writeFileSync(join(folder, "clockgrove-media.mjs"), `
    import { existsSync, watch } from "node:fs";
    import { buffer } from "node:stream/consumers";
    const frame = await buffer(process.stdin);
    const end = frame.indexOf(10);
    const job = JSON.parse(frame.subarray(0, end));
    if (process.argv[2] === "validate-assets") {
      // The local factory synthesizes its output and needs no external assets.
      console.log(JSON.stringify({ valid: true }));
    } else if (job.kind === "play" || job.kind === "clip") {
      const words = job.kind === "clip" ? "sea wind" : job.world.lines.map(line => line.text).join(" ") || job.world.place.name;
      if (words.includes("broken mast")) process.exit(1);
      if (words.includes("red sails")) {
        const gate = ${JSON.stringify(join(directory, "release"))};
        await new Promise(resolve => {
          const ready = () => { if (existsSync(gate)) { watcher.close(); resolve(); } };
          const watcher = watch(${JSON.stringify(directory)}, ready);
          ready();
        });
      }
      console.log(JSON.stringify({ type: "audio/mpeg", transcript: [{ start: 0, end: 1, name: words }], spentMicrousd: 1 }));
      process.stdout.write(words);
    } else {
      const type = job.kind === "photo" ? "image/jpeg" : "audio/mp4";
      console.log(JSON.stringify({ status: "passed", words: "Red sails.", type, spentMicrousd: 1 }));
      process.stdout.write(frame.subarray(end + 1));
    }
  `);
}

function postgresPath() {
  const config = spawnSync("pg_config", ["--bindir"], { encoding: "utf8" });
  return [process.env.PATH, config.stdout?.trim()].filter(Boolean).join(":");
}

export const missingPostgres = (spawnSync("initdb", ["--version"], { env: { ...process.env, PATH: postgresPath() } }).error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

export async function world(t: TestContext, receive: (request: Request) => Promise<Response>, race: boolean | "automatic" = false, uploads?: object, requestsPerMinute?: number, radio = false) {
  const dir = mkdtempSync(join(tmpdir(), "race-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  // Only the child trusts this temporary certificate. News requires a listed HTTPS origin.
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1", "-days", "1"], { stdio: "ignore" });
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const reply = await receive(new Request(new URL(req.url!, callback), {
      method: "POST", headers: req.headers as Record<string, string>, body,
    }));
    res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const callback = "https://127.0.0.1:" + (server.address() as AddressInfo).port;
  if (uploads || radio) localFactory(dir);
  const model = { model: "local", maxMicrousd: 100000 };
  const settings = {
    look: {
      pieces: {}, style: "local", kind: "local", size: [1, 1], token: [1, 1],
      slots: { you: [0, 0], things: [], people: [] }, places: {}, radio: {}, sounds: {},
    },
    paid: {
      allowanceMicrousd: 10_000_000, limitMicrousd: 10_000,
      making: { painter: model, reader: { ...model, model: "reader" }, sound: model },
    },
  };
  const child = spawn(process.execPath, [fileURLToPath(engine), "world", "dev", "--pack", pack(join(dir, "pack"), race === true, Boolean(uploads || radio), race === "automatic"),
    ...(radio ? ["--spend-cap", "1"] : []),
    ...(requestsPerMinute === undefined ? [] : ["--requests-per-minute", String(requestsPerMinute)]),
    "--port", "0", "--client-origin", callback], {
    cwd: dir,
    env: {
      ...process.env, ...(radio && { WORLD_MEDIA: JSON.stringify(settings), VERCEL_AI_GATEWAY_API_KEY: "local-test-factory" }),
      ...(uploads && { PLAYER_MEDIA: JSON.stringify(uploads) }), PATH: postgresPath(), HOME: dir, XDG_STATE_HOME: dir, WRANGLER_SEND_METRICS: "false",
      NODE_EXTRA_CA_CERTS: cert, SSL_CERT_FILE: cert,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Never forward raw CLI output. Only expose the rejected extension version.
  let prerequisite = "";
  createInterface({ input: child.stderr }).on("line", (line) => {
    const version = /pgvector 1\.0\.x, or .*?found (none|\d+\.\d+\.\d+)/.exec(line)?.[1];
    if (version) prerequisite = " (requires pgvector 1.0.x or 0.8.6+ in 0.8, found " + version + ")";
  });
  const exited = once(child, "close");
  t.after(async () => {
    child.kill();
    await exited;
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // The rest of the ready line contains credentials.
  const lines = createInterface({ input: child.stdout });
  const [line] = await Promise.race([once(lines, "line"), exited.then(() => [])]);
  assert.ok(line, "world dev exited before readiness" + prerequisite);
  const { origin, owner, scope } = JSON.parse(line);
  async function advanceWall(spanMs: number) {
    const response = await fetch(new URL("/v1/runtime/clock/advance-wall", origin), {
      method: "POST", headers: { authorization: `Bearer ${owner.credential}`, "content-type": "application/json" },
      body: JSON.stringify({ ...scope, spanMs }),
    });
    assert.ok(response.ok, "clock advance failed with status " + response.status);
  }
  return { url: new URL("/mcp", origin).href, callback, advanceWall, release: () => writeFileSync(join(dir, "release"), "") };
}
