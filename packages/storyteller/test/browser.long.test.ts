import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";

import { liveWorld } from "./fake-live-world.ts";
import { eveApp } from "./eve-app.ts";
import { DEFAULT_CARD } from "../extension/lib/card.ts";
import { deliver, FILES_ATTRIBUTE, sealFiles, ticketIn } from "../extension/lib/media.ts";
import { table } from "../extension/lib/table.ts";
import { from, savedState, texter } from "./fake-world.ts";
import { mediaWorld } from "./media-world.ts";
import { prepared, UNPAINTED } from "./world-media.ts";

// A wide 1024 x 512 PNG and silence encoded by ffmpeg.
const image = "iVBORw0KGgoAAAANSUhEUgAABAAAAAIAAQAAAAA0tiMUAAAACXBIWXMAAAABAAAAAQBPJcTWAAABP0lEQVR4nO3UMREAAAgDMZwjHWT8kirIdfi5eAOw8foHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdAAAAEAHAAAAdACgBjywaQ4CmKv6rQAAAABJRU5ErkJggg==";
const audio = "SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYyLjMuMTAwAAAAAAAAAAAAAAD/4xjEAAAAA0gAAAAATEFNRTMuMTAxIChiZXRhIDMpVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjEwMSAoYmV0YSAzKVX/4xjEOwAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4xjEdgAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4xjEsQAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/4xjExAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=";
const code = "browser-test-code";
const secret = "a separate secret for testing";

async function app(t: TestContext, url: string, key = secret) {
  const template = join(import.meta.dirname, "../../../template");
  const dir = mkdtempSync(join(tmpdir(), "browser-"));
  for (const name of ["agent", "lib", "app", "next.config.ts", "package.json", "tsconfig.json", "vercel.json"]) {
    cpSync(join(template, name), join(dir, name), { recursive: true });
  }
  symlinkSync(join(template, "node_modules"), join(dir, "node_modules"));
  cpSync(join(import.meta.dirname, "texting/model.ts"), join(dir, "lib/model.ts"));
  const agent = join(dir, "agent/agent.ts");
  writeFileSync(agent, 'import { model } from "../lib/model.ts";\n' +
    readFileSync(agent, "utf8").replace(/model: "[^"]+"/, "model").replace(/\n\s*reasoning: "[^"]+",/, ""));
  mkdirSync(join(dir, ".eve/cache"), { recursive: true });
  // The local development subagent also looks up the scripted model by name.
  const providers = [{ provider: "eve-mock", providerModelId: "model", contextWindowTokens: 1_000_000 }];
  const models = [{ slug: "eve-mock/model", providers }];
  const catalog = { kind: "eve-model-catalog-cache", version: 2, fetchedAt: new Date().toISOString(), models, providerAliases: {} };
  writeFileSync(join(dir, ".eve/cache/model-catalog.json"), JSON.stringify(catalog));

  const child = spawn(process.execPath, [join(template, "node_modules/next/dist/bin/next"), "dev", "--webpack", "-p", "0", "-H", "127.0.0.1"], {
    cwd: dir, detached: true,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", TRACES: dir, WORLD_URL: url, WORLD_LIVE: "true", ACCESS_CODE: code, STORYTELLER_SECRET: key },
  });
  const stopped = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null) process.kill(-child.pid!, "SIGKILL");
    await stopped;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  let log = "";
  const ready = Promise.withResolvers<string>();
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => {
    log += chunk;
    const address = log.match(/http:\/\/127\.0\.0\.1:\d+/);
    if (address) ready.resolve(address[0]);
  });
  void stopped.then(() => ready.reject(new Error("Next stopped")));
  const site = await ready.promise;
  // The first request builds the page. On a busy machine that outlasts the browser's own limit.
  await (await fetch(site)).arrayBuffer();
  return { site, model: () => readFileSync(join(dir, "model.jsonl"), "utf8"), log: () => log };
}

async function say(page: Page, text: string) {
  const replies = page.locator(".messages p.assistant:not(.waiting)");
  const count = await replies.count();
  await page.getByLabel("Message").fill(text);
  await page.getByLabel("Message").press("Enter");
  const alert = page.locator(".messages [role=alert]");
  await replies.nth(count).or(alert).first().waitFor();
  await page.locator(".waiting").waitFor({ state: "hidden" });
  assert.deepEqual(await alert.allTextContents(), []);
}

async function leavePhoto(url: string) {
  const cards = { phone: { ...DEFAULT_CARD, media: { pictures: true, sound: true }, files: true } };
  const player = table(() => ({ url, live: true, secret, cards }), savedState());
  let turn = 0;
  const ctx = (attributes = {}) => ({
    ...from({ ...texter("+15551234567"), attributes }, ++turn), conversation: { channel: { kind: "channel:phone" } },
  });
  await player.start(ctx());
  await player.news(ctx({ [FILES_ATTRIBUTE]: sealFiles([{ kind: "photo", ref: "photo" }], secret) }));
  const consent = await player.photos(ctx(), { agree: true });
  const work: Promise<unknown>[] = [];
  await deliver({ text: "", secret, ticket: ticketIn(consent) }, {
    post: async () => {}, files: { open: async () => Buffer.from(image, "base64"), forget: async () => {} },
  }, job => work.push(job));
  await Promise.all(work);
  await player.act([{ do: "leave your photo here" }], ctx());
}

async function launch(t: TestContext) {
  const browser = await chromium.launch().catch(async error => {
    if (!process.env.CI || !String(error).includes("Executable doesn't exist")) throw error;
    execFileSync(process.execPath, [fileURLToPath(new URL("./cli.js", import.meta.resolve("playwright"))), "install", "--with-deps", "--only-shell", "chromium"]);
    return chromium.launch();
  });
  t.after(() => browser.close());
  return browser;
}

const paintingAlt = "Made by AI. A painting of the Lighthouse hall.";
const emptyFacts = { carried: [], conditions: [], changes: [], compared: true };
function paintingWith(facts: unknown, alt = "You carry: nothing. Since your last look: nothing changed.", text = paintingAlt) {
  return [
    { type: "image", mimeType: "image/png", data: image },
    { type: "text", text, _meta: { alt, facts } },
  ];
}

test("painting captions stay with the delayed turn and leave with the image on reload", async t => {
  const browser = await launch(t);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const name = "<b>lamp</b>" + "x".repeat(60);
  const world = await mediaWorld(t, async (form, answer) => {
    if (form !== "painting") return prepared(form, answer).map(part =>
      part.type === "image" ? { ...part, mimeType: "image/png", data: image } : part);
    started.resolve();
    await release.promise;
    return [{ type: "text", text: paintingAlt }, ...paintingWith({
      carried: [name, "rope (wet)"], conditions: ["You are cold."],
      lightLeft: { name: "torch", left: 0, capacity: 6 }, changes: ["you took rope"], compared: true,
    }, "You are cold.", "Made by AI.")];
  });
  const { site } = await app(t, world.url);
  const page = await browser.newPage({ viewport: { width: 360, height: 844 } });
  await page.goto(site);
  await say(page, "I'm Ada, tell me a long story");
  await started.promise;
  await say(page, "do go north");
  const drawing = page.getByAltText("A drawing of the Chart gallery.");
  await drawing.waitFor();
  release.resolve();
  const late = page.getByAltText(paintingAlt, { exact: true });
  await late.evaluate((img: HTMLImageElement) => img.decode());
  assert.equal(await late.getAttribute("alt"), paintingAlt);
  assert.equal(await page.getByRole("img", { name: paintingAlt }).count(), 1);
  const expected = `You carry ${name}, rope (wet) · torch: 0 of 6 left (gone out) · you took rope`;
  const caption = page.locator(".messages img + small");
  assert.deepEqual(await caption.allTextContents(), [expected]);
  assert.equal(await caption.locator("b").count(), 0);
  assert.equal(await late.evaluate(img => img.nextElementSibling?.textContent), expected);
  assert.equal(await late.evaluate(img => img.compareDocumentPosition(document.querySelectorAll(".user")[1]!) & Node.DOCUMENT_POSITION_FOLLOWING), 4);
  const tree = await page.locator(".messages").ariaSnapshot();
  assert.ok(tree.includes("rope (wet)"));
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  assert.equal(nodes.find(n => n.role?.value === "image" && n.name?.value === paintingAlt)?.description?.value, "You are cold.");
  assert.equal(await page.getByText("You are cold.").isVisible(), false);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    assert.deepEqual(await caption.evaluate(node => {
      const style = getComputedStyle(node);
      const pane = node.parentElement!;
      window.getSelection()!.selectAllChildren(node);
      return [style.color === getComputedStyle(document.body).color, pane.scrollWidth === pane.clientWidth,
        node.clientHeight > parseFloat(style.lineHeight), window.getSelection()!.toString()];
    }), [true, true, true, expected]);
  }
  await page.reload();
  await page.getByText(paintingAlt, { exact: true }).waitFor();
  assert.equal(await page.locator(".messages img, .messages small").count(), 0);
  assert.equal(await page.getByText(expected).count(), 0);
});

test("painting fallbacks preserve the image and omit empty or malformed facts", async t => {
  const browser = await launch(t);
  let facts: unknown;
  const world = await mediaWorld(t, (form, answer) => form === "painting" ? paintingWith(facts) : prepared(form, answer));
  const { site } = await app(t, world.url);
  for (facts of [undefined, emptyFacts, { ...emptyFacts, changes: ["Nothing changed."] }, { ...emptyFacts, carried: [42] },
    { ...emptyFacts, lightLeft: { name: "lamp", left: 2, capacity: 4 } }]) {
    const page = await browser.newPage();
    await page.goto(site);
    await say(page, "I'm Ada, tell me a short story");
    const picture = page.locator(".messages img");
    await picture.evaluate((img: HTMLImageElement) => img.decode());
    assert.equal(await picture.getAttribute("alt"), paintingAlt);
    const expected = facts && typeof facts === "object" && "lightLeft" in facts ? ["lamp: 2 of 4 left"] : [];
    assert.deepEqual(await page.locator(".messages small").allTextContents(), expected);
    assert.doesNotMatch(await page.locator(".messages").innerText(), /nothing changed/i);
    await page.close();
  }
});

test("reading from the first line across a late picture, reload and another turn", async t => {
  const browser = await launch(t);
  const world = await mediaWorld(t, (form, answer) => prepared(form, answer).map(part =>
    part.type === "image" ? { ...part, mimeType: "image/png", data: image } : part));
  const { site } = await app(t, world.url);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(site);
  const picture = Promise.withResolvers<void>();
  await page.route("**/api/media", async route => {
    await picture.promise;
    await route.continue();
  });
  await say(page, "I'm Ada, tell me a long story");
  const story = page.locator(".messages .assistant").first();
  const position = () => story.evaluate(node => {
    const pane = node.parentElement!;
    const rect = node.getBoundingClientRect();
    return { top: rect.top - pane.getBoundingClientRect().top, tall: rect.height > pane.clientHeight };
  });
  const first = await position();
  assert.ok(first.tall && Math.abs(first.top) < 1, JSON.stringify(first));
  assert.equal(await page.locator("img").count(), 0);
  picture.resolve();
  await page.locator(".messages img").first().evaluate((img: HTMLImageElement) => img.decode());
  assert.deepEqual(await position(), first);

  await page.reload();
  await page.getByText("Made by AI. A painting of the Lighthouse hall.", { exact: true }).waitFor();
  assert.deepEqual(await position(), first);

  const pane = page.locator(".messages");
  const send = Promise.withResolvers<void>();
  await page.route("**/*", async route => {
    if (route.request().method() === "POST") await send.promise;
    await route.continue();
  });
  const pending = say(page, "Tell me more");
  await page.locator(".waiting").waitFor();
  const visible = () => pane.evaluate(chat => {
    const bounds = chat.getBoundingClientRect();
    return Array.from(chat.querySelectorAll(".user, .assistant")).slice(-2).every(node => {
      const rect = node.getBoundingClientRect();
      return rect.top >= bounds.top && rect.bottom <= bounds.bottom + 1;
    });
  });
  assert.ok(await visible());
  await pane.evaluate(chat => new Promise<void>(resolve => {
    chat.addEventListener("scroll", () => resolve(), { once: true });
    chat.scrollTop = 0;
  }));
  send.resolve();
  await pending;
  assert.equal(await pane.evaluate(chat => chat.scrollTop), 0);
  await say(page, "Tell me more");
  assert.ok(await visible());
});

test("older media preserves the current turn and following while waiting", async t => {
  const browser = await launch(t);
  const painting = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const world = await mediaWorld(t, async (form, answer) => {
    if (form === "painting") {
      started.resolve();
      await painting.promise;
    }
    return prepared(form, answer).map(part =>
      part.type === "image" ? { ...part, mimeType: "image/png", data: image } : part);
  });
  const { site } = await app(t, world.url);
  for (const scenario of ["complete", "waiting", "clamped"]) {
    const waiting = scenario !== "complete";
    const clamped = scenario === "clamped";
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(site);
    const picture = Promise.withResolvers<void>();
    const ready = Promise.withResolvers<void>();
    if (waiting) {
      // The server has finished the picture, but the page hasn't received it yet.
      await page.route("**/api/media", async route => {
        const response = await route.fetch();
        ready.resolve();
        await picture.promise;
        await route.fulfill({ response });
      }, { times: 1 });
    }
    await say(page, clamped ? "I'm Ada, tell me a short story" : "I'm Ada, tell me a long story");
    if (waiting) {
      await ready.promise;
      if (!clamped) await say(page, "Another long story");
    } else {
      // Keep the first painting inside the world until the next ticket has been served.
      await started.promise;
      await say(page, "do go north");
      await page.getByAltText("A drawing of the Chart gallery.").waitFor();
      await say(page, "Tell me more");
    }

    const send = Promise.withResolvers<void>();
    if (waiting) {
      await page.route("**/*", async route => {
        if (route.request().method() === "POST") await send.promise;
        await route.continue();
      });
    }
    const pending = waiting ? say(page, "Another long story") : undefined;
    if (waiting) await page.locator(".waiting").waitFor();
    const player = page.locator(".messages .user").last();
    const position = () => player.evaluate(node => node.getBoundingClientRect().top);
    if (clamped) {
      // Leave less space below the indicator than the incoming picture and caption need.
      const slack = await page.locator(".waiting").evaluate(node =>
        node.parentElement!.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom);
      await page.setViewportSize({ width: 390, height: Math.round(844 - slack + 24) });
      assert.equal(await player.evaluate(node => node.parentElement!.scrollTop), 0);
    }
    const before = await position();
    const alt = "Made by AI. A painting of the Lighthouse hall.";
    assert.equal(await page.getByAltText(alt).count(), 0);
    painting.resolve();
    picture.resolve();
    const late = page.getByAltText(alt, { exact: true });
    await late.evaluate((img: HTMLImageElement) => img.decode());
    assert.equal(await page.getByText(alt, { exact: true }).count(), 0);
    assert.deepEqual(await late.evaluate(img => {
      const messages = Array.from(img.parentElement!.children);
      return messages.slice(0, messages.indexOf(img)).filter(node => node.matches(".user, .assistant")).map(node => node.className);
    }), ["user", "assistant"]);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const after = await position();
    send.resolve();
    await pending;
    if (clamped) assert.ok(Math.abs(after - before - 24) < 1, JSON.stringify({ before, after }));
    else assert.ok(Math.abs(after - before) < 1, JSON.stringify({ before, after }));
    const reply = await page.locator(".messages .assistant").last().evaluate(node => {
      const bounds = node.parentElement!.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      return { top: rect.top - bounds.top, bottom: rect.bottom - bounds.bottom };
    });
    if (waiting) assert.ok(Math.abs(reply.top) < 1, JSON.stringify(reply));
    else assert.ok(reply.top >= 0 && reply.bottom <= 1, JSON.stringify(reply));
    await page.close();
  }
});

test("browser guests see and hear only their own turns", { timeout: 300_000 }, async t => {
  const browser = await launch(t);
  const slow = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  let fail = false;
  let paintingFallback = false;
  let unpainted = false;
  // The guests share one loopback quota and can make over 100 requests in under a minute.
  const requestsPerMinute = 240;
  const world = await mediaWorld(t, async (form, answer) => {
    if (form === "sound") {
      asked.resolve();
      await slow.promise;
    }
    if (fail) return [];
    if (unpainted && form === "painting") return UNPAINTED;
    // A failed painting can already include its replacement in the same response.
    const drawing = paintingFallback && form === "painting";
    const parts = prepared(drawing ? "pictures" : form, answer);
    if (drawing) parts.unshift({ type: "text", text: "Verification failed." });
    return parts.map(part => part.type === "text" ? part : {
      ...part, mimeType: part.type === "image" ? "image/png" : "audio/mpeg", data: part.type === "image" ? image : form === "radio" ? "YmFk" : audio,
    });
  }, requestsPerMinute);
  await leavePhoto(world.url);
  const { site, model, log } = await app(t, world.url);
  const viewport = { width: 390, height: 844 };
  const sleeper = await browser.newPage({ viewport });
  const resources: string[] = [];
  sleeper.on("request", request => {
    if (["font", "image"].includes(request.resourceType())) resources.push(request.url());
  });
  let asleep = true;
  const methods = new Set<unknown>();
  // Fake-only public metadata: the installed Clockgrove engine supplies a service name and narrator rules.
  const title = "The Quiet Shore";
  const description = "Find a home for your crew.";
  let metadata: { title?: string; description?: string } = { title, description };
  const discovery: NonNullable<typeof world.discovery> = ({ method, id }, res) => {
    methods.add(method);
    if (asleep) {
      res.writeHead(503).end();
    } else {
      assert.equal(method, "server/discover");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        jsonrpc: "2.0", id, result: {
          supportedVersions: ["2026-07-28"], capabilities: { tools: {} },
          _meta: { "io.modelcontextprotocol/serverInfo": { name: "internal-service", version: "1", ...metadata } },
          instructions: "World: Internal notes\nPurpose: Keep narrator notes private.",
        },
      }));
    }
    return true;
  };
  world.discovery = discovery;
  const loaded = await sleeper.goto(site, { waitUntil: "commit" });
  assert.equal(loaded?.status(), 200, log().slice(-1400));
  const fallback = await sleeper.waitForResponse("**/api/world");
  assert.equal(fallback.status(), 200, log().slice(-1400));
  await fallback.finished();
  assert.ok(methods.size);
  assert.equal(await sleeper.title(), "A World of Your Own");
  assert.equal(await sleeper.locator("h1").innerText(), await sleeper.title());
  assert.equal(await sleeper.locator("header p").innerText(),
    "Explore a story by telling the storyteller what you want to do. The world changes with your choices.");
  const owner = await fallback.json();
  const start = sleeper.getByRole("button", { name: "Start playing" });
  for (const colorScheme of ["light", "dark"] as const) {
    await sleeper.emulateMedia({ colorScheme });
    assert.equal(await sleeper.evaluate(async () => {
      await document.fonts.ready;
      const root = document.documentElement;
      const chat = document.querySelector(".messages")!;
      return Array.from(document.fonts).some(font => font.family.includes("Literata Variable") && font.status === "loaded") &&
        getComputedStyle(document.body).fontFamily.includes("Literata Variable") &&
        root.scrollWidth <= innerWidth && root.scrollHeight <= innerHeight &&
        chat.scrollWidth <= chat.clientWidth && chat.scrollHeight <= chat.clientHeight;
    }), true);
    assert.deepEqual(await sleeper.evaluate(() => [
      getComputedStyle(document.body).backgroundImage,
      getComputedStyle(document.querySelector("h1")!, "::before").content,
    ]), ["none", "none"]);
    for (const element of [sleeper.locator("h1"), sleeper.locator("header p"), start, sleeper.getByLabel("Message")]) {
      const box = await element.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= viewport.height && box.x >= 0 && box.x + box.width <= viewport.width);
    }
  }
  assert.ok(resources.length && resources.every(url => url.startsWith(site + "/") && url.endsWith(".woff2")));
  assert.ok([...methods].every(method => method === "server/discover" || method === "initialize"));
  world.discovery = undefined;
  await start.click();
  await sleeper.getByAltText("Made by AI. A painting of the Lighthouse hall.").waitFor();
  await sleeper.close();

  const guest = await browser.newPage();
  asleep = false;
  world.discovery = discovery;
  const ready = guest.waitForResponse("**/api/world");
  await guest.goto(site);
  const details = await (await ready).json();
  assert.deepEqual(details, { name: "The Quiet Shore", purpose: "Find a home for your crew." });
  await guest.getByRole("heading", { name: "The Quiet Shore" }).waitFor();
  assert.equal(await guest.title(), "The Quiet Shore");
  assert.equal(await guest.locator("header p").innerText(), "Find a home for your crew.");
  metadata = { title };
  assert.deepEqual(await (await guest.request.get(site + "/api/world")).json(), { name: title, purpose: owner.purpose });
  metadata = { description };
  assert.deepEqual(await (await guest.request.get(site + "/api/world")).json(), { name: owner.name, purpose: description });
  metadata = { title, description };
  world.discovery = undefined;
  paintingFallback = true;
  await say(guest, "Hi, I'm Ada");
  assert.equal(await guest.locator(".messages img").first().getAttribute("alt"), "A drawing of the Lighthouse hall.");
  paintingFallback = false;
  unpainted = true;
  await say(guest, "look");
  await guest.getByAltText("A drawing of the Lighthouse hall.").nth(1).waitFor();
  unpainted = false;
  await guest.close();
  const page = await browser.newPage({ viewport });
  const other = await browser.newPage();
  const enter = async (guest: Page) => {
    const result = await guest.request.post(site + "/api/enter", { form: { code }, maxRedirects: 0 });
    assert.equal(result.status(), 303);
  };
  await enter(page);
  // Hold the discovery response until the first turn has replaced the welcome.
  const turn = Promise.withResolvers<void>();
  await page.route("**/api/world", async route => {
    await turn.promise;
    await route.fulfill({ json: details });
  });
  await page.goto(site);
  await say(page, "Hi, I'm Ada");
  const painting = page.getByAltText("Made by AI. A painting of the Lighthouse hall.");
  await painting.waitFor();
  turn.resolve();
  await page.waitForFunction(() => document.title === "The Quiet Shore");
  await page.unroute("**/api/world");
  assert.match(await page.locator(".messages").innerText(), /Lighthouse hall/);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await painting.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const chat = img.parentElement!;
      return img.width <= chat.clientWidth && img.width === img.height * 2 && img.naturalWidth === 1024 &&
        chat.scrollWidth === chat.clientWidth && document.documentElement.scrollWidth <= innerWidth;
    }), true);
  }
  await page.setViewportSize(viewport);
  await say(page, "do view or play photograph");
  await page.getByAltText("Red sails.").waitFor();
  const drawing = Promise.withResolvers<void>();
  await page.route("**/api/media", async route => {
    await drawing.promise;
    await route.continue();
  }, { times: 1 });
  const response = page.waitForResponse("**/api/media");
  await say(page, "do go north");
  const reply = page.locator(".messages p.assistant").last();
  const top = await reply.evaluate(node => node.getBoundingClientRect().top);
  drawing.resolve();
  const file = await response;
  assert.equal(file.status(), 200);
  assert.match(file.headers()["cache-control"]!, /private, no-store/);
  await page.getByAltText("A drawing of the Chart gallery.").evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    await new Promise(requestAnimationFrame);
  });
  assert.equal(await reply.evaluate(node => node.getBoundingClientRect().top), top);
  const data = file.request().postDataJSON();
  const refused = async () => {
    const copy = await other.request.post(file.url(), { data });
    assert.equal(copy.status(), 404);
    assert.equal((await copy.body()).length, 0);
  };
  await refused();
  await enter(other);
  await refused();
  await say(page, "how does it sound?");
  await asked.promise;
  await say(page, "stop pictures please");
  const reading = page.locator(".messages p.assistant").nth(-2);
  // Read the earlier reply while its own clip is pending.
  await reading.evaluate(node => new Promise<void>(resolve => {
    node.parentElement!.addEventListener("scroll", () => resolve(), { once: true });
    node.scrollIntoView({ block: "center" });
  }));
  const line = await reading.evaluate(node => node.getBoundingClientRect().top);
  slow.resolve();
  const clip = page.locator("audio").first();
  await clip.waitFor();
  await clip.evaluate(async (audio: HTMLAudioElement) => {
    if (!audio.readyState) await new Promise(resolve => audio.addEventListener("loadedmetadata", resolve, { once: true }));
    await new Promise(requestAnimationFrame);
  });
  assert.equal(await reading.evaluate(node => node.getBoundingClientRect().top), line);
  assert.equal(await page.evaluate(() => {
    const chat = document.querySelector(".messages")!;
    return chat.scrollWidth === chat.clientWidth && document.documentElement.scrollWidth <= innerWidth &&
      Array.from(chat.querySelectorAll("img,audio")).every(file => file.clientWidth <= chat.clientWidth);
  }), true);
  const transcript = page.getByText("Wind in the Chart gallery.", { exact: true }).first();
  const summary = page.locator(".messages summary").first();
  assert.equal(await transcript.isVisible(), false);
  const session = await page.context().newCDPSession(page);
  const expanded = async () => {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const control = nodes.find(node => node.role?.value === "DisclosureTriangle" && node.name?.value === "Transcript");
    return control?.properties?.find(property => property.name === "expanded")?.value.value;
  };
  assert.equal(await expanded(), false);
  await summary.focus();
  await page.keyboard.press("Enter");
  await transcript.waitFor();
  assert.equal(await expanded(), true);
  assert.equal(await clip.evaluate(async (element: HTMLAudioElement) => {
    const stopped = element.paused;
    await element.play();
    const playing = !element.paused;
    element.pause();
    return element.controls && stopped && playing && element.paused;
  }), true);
  await say(page, "look");
  assert.equal(await page.locator("img").count(), 3);
  await say(page, "pictures on");
  await say(page, "turn sound on");
  await say(page, "look");
  await page.getByAltText("Made by AI. A painting of the Chart gallery.").waitFor();
  const broken = page.getByText("Made by AI. Ann: Mind the step in the Chart gallery.", { exact: true }).first();
  await broken.waitFor();
  assert.equal(await broken.evaluate(element => element.closest("details")?.open), true);
  // The settings turn also redeems a ticket. Finish it before watching for the failed painting.
  const muted = page.waitForResponse("**/api/media");
  await say(page, "turn sound off");
  await (await muted).finished();
  fail = true;
  const failed = page.waitForResponse("**/api/media");
  await say(page, "look");
  await (await failed).finished();
  assert.equal(await page.locator("img").count(), 4);
  const transcripts = page.locator(".messages details p");
  const spoken = await transcripts.allTextContents();
  const words = await page.locator(".messages p").allTextContents();
  const before = world.turns.length;
  world.discovery = discovery;
  await page.reload();
  await page.waitForFunction(() => document.title === "The Quiet Shore");
  world.discovery = undefined;
  await page.getByText("A drawing of the Chart gallery.", { exact: true }).waitFor();
  await page.getByText("Made by AI. A painting of the Lighthouse hall.", { exact: true }).waitFor();
  assert.equal(await page.locator("img,audio").count(), 0);
  assert.deepEqual(await transcripts.allTextContents(), spoken);
  assert.equal(await page.locator("details[open]").count(), 0);
  assert.equal(await transcript.isVisible(), false);
  await summary.press("Space");
  await transcript.waitFor();
  assert.deepEqual((await page.locator(".messages p").allTextContents()).filter(text => words.includes(text)), words);
  assert.equal(world.turns.length, before);
  assert.ok(!model().includes(data.ticket) && !model().includes(image) && !model().includes(audio));

  fail = false;
  world.budget.spent = true;
  const local = await browser.newPage();
  await local.goto(site);
  await say(local, "Hi, I'm Ada");
  assert.match(await local.locator(".messages").innerText(), /Lighthouse hall/);
  assert.equal(await local.locator("img,audio").count(), 0);
  assert.ok(!log().includes("Set STORYTELLER_SECRET"));

  const short = await app(t, world.url, "short");
  const plain = await browser.newPage();
  await plain.goto(short.site);
  await say(plain, "Hi, I'm Ada");
  assert.match(await plain.locator(".messages").innerText(), /Lighthouse hall/);
  assert.equal(await plain.locator("img,audio").count(), 0);
  assert.ok(/Set STORYTELLER_SECRET to at least 16 characters/.test(short.log()));
});

test("private help comes before the scripted reply by text and in the browser, even on reload", async t => {
  const text = "  Words for you.\nOnly you.  ";
  const resource = [
    "Call or text 988 (24/7). Call 988. 24 hours a day. Samaritans 116 123 (24 hours)",
    "Call 911 1-800-273-8255 or 1-800-273-TALK (8255). Text HOME to 741741.",
    "Call +44 (0)20 7946 0958 Mon-Fri 0900-1700 from 2027-01-02. Lifeline 13 11 14 or text us on 85258.",
    "In 2026, 1234567890123456. Call 116 123 free of charge or +44 20 7946 0958. 988lifeline.org www.findahelpline.com https://example.org/help.",
  ].join("\n");
  const expected = text + "\n\n" + resource;
  const phone = "+15551234567";
  const appByText = await eveApp(t, await liveWorld([null, { text, resource }]), { PLAYERS: phone, WORLD_LIVE: "true" });
  await appByText.says(phone, "I'm Ada");
  const replies = await appByText.says(phone, "do wait, say: hello", 2);
  assert.equal(replies[0], expected);
  assert.match(replies[1]!, /already been given/);
  assert.doesNotMatch(JSON.stringify(appByText.lines("model.jsonl")), /Only you|example\.org\/help/);

  const world = await liveWorld([{ text, resource }]);
  t.after(world.close);
  const { site, model, log } = await app(t, world.url);
  const page = await (await launch(t)).newPage({ viewport: { width: 390, height: 500 } });
  await page.goto(site);
  await say(page, "I'm Ada, tell me a long story");
  await say(page, "do wait");
  const help = page.locator(".messages aside.help");
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await help.waitFor();
    assert.deepEqual(await help.allTextContents(), [expected]);
    assert.deepEqual(await help.locator("a").evaluateAll(links => links.map(link => link.getAttribute("href"))), [
      "tel:988", "tel:988", "tel:116123", "tel:911", "tel:18002738255", "tel:18002738255", "sms:741741",
      "tel:+442079460958", "tel:131114", "sms:85258",
      "tel:116123", "tel:+442079460958", "https://988lifeline.org", "https://www.findahelpline.com", "https://example.org/help",
    ]);
    assert.ok(await help.evaluate(el => {
      const pane = el.closest(".messages")!.getBoundingClientRect();
      const top = el.getBoundingClientRect().top;
      return top >= pane.top - 1 && top < pane.bottom - 40;
    }), "the beginning of help is in view");
    assert.match(await page.locator("aside.help + p.assistant").innerText(), /already been given/);
  }
  assert.doesNotMatch(model() + log() + await (await page.request.get(site + "/api/world")).text(), /Only you|example\.org\/help/);
});

test("browser drawing follows its own turn after another move", async t => {
  const browser = await launch(t);
  const clip = "turn-" + "ab".repeat(16);
  let ready = false;
  const requested = Promise.withResolvers<void>();
  const world = await mediaWorld(t, (form, answer) => {
    const content = prepared(form, answer).map(part =>
      part.type === "image" ? { ...part, mimeType: "image/png", data: image } : part);
    if (form === "pictures" && JSON.stringify(content).includes("Chart gallery")) {
      world.pending.set(clip, () => ready ? { content } : { clip, content: [] });
      requested.resolve();
      return { clip };
    }
    return content;
  });
  const { site } = await app(t, world.url);
  const page = await browser.newPage();
  await page.goto(site);
  await say(page, "I'm Ada, tell me a short story");
  await page.getByAltText("Made by AI. A painting of the Lighthouse hall.").waitFor();
  await say(page, "do go north");
  const gallery = page.getByAltText("A drawing of the Chart gallery.");
  await requested.promise;
  assert.ok(world.pending.has(clip));
  await say(page, "do go south");
  await page.getByAltText("A drawing of the Lighthouse hall.").waitFor();
  assert.equal(await gallery.count(), 0);
  ready = true;
  await gallery.waitFor();
  assert.equal(await gallery.evaluate(img => {
    const messages = Array.from(img.parentElement!.children);
    return messages.slice(0, messages.indexOf(img)).filter(node => node.matches(".assistant")).length;
  }), 2);
});
