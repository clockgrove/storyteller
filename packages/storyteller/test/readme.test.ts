import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import GithubSlugger from "github-slugger";
import { marked } from "marked";

const root = new URL("../../../", import.meta.url);
const read = (page: string) => readFileSync(new URL(page, root), "utf8");
const npm = "packages/storyteller/README.md";
const readmes = ["README.md", npm, "template/README.md", "evals/README.md"];
const blob = "https://github.com/clockgrove/storyteller/blob/main/";
const media = "https://media.githubusercontent.com/media/clockgrove/storyteller/main/";

test("npm shares the opening and the quick start deploys the standalone template", () => {
  const opening = read("README.md").split("\n## Quick start")[0];
  assert.ok(opening.includes(media + "assets/icon.png"));
  assert.ok(read(npm).startsWith(opening));
  const button = read("template/README.md").split("\n").find(line => line.startsWith("[![Deploy with Vercel]"));
  assert.ok(button && read("README.md").includes(button));
});

test("both READMEs quote the recorded player message and final reply", () => {
  const recording = "docs/lighthouse.json";
  const { player, reply } = JSON.parse(read(recording)).turns[1];
  const exchange = `> **Player** — ${player}\n>\n> **Storyteller** — ${reply}\n`;
  for (const page of ["README.md", npm]) {
    const opening = read(page).split("\n## Quick start")[0];
    assert.ok(opening.includes(exchange), page);
    assert.ok(opening.includes(`](${blob}${recording})`), page);
  }
});

test("documentation links reach files and headings, including absolute links on npm", () => {
  const pages = [...readmes, "docs/development.md", "docs/skills.md", "template/GUIDE.md", "packages/storyteller/GUIDE.md"];
  for (const page of pages) {
    const check = (href: string) => {
      const message = page + " → " + href;
      if (page === npm) assert.match(href, /^https:\/\//, message);
      const url = new URL(href.replace(blob, root.href).replace(media, root.href), new URL(page, root));
      if (url.protocol === "https:") return;
      assert.ok(url.href.startsWith(root.href) && existsSync(url), message);
      if (url.hash) {
        const slugger = new GithubSlugger();
        const headings = marked.lexer(readFileSync(url, "utf8"))
          .flatMap(token => token.type === "heading" ? [slugger.slug(token.text)] : []);
        assert.ok(headings.includes(decodeURIComponent(url.hash.slice(1))), message);
      }
    };
    marked.walkTokens(marked.lexer(read(page)), token => {
      if (token.type === "link" || token.type === "image") check(token.href);
      if (token.type === "html") {
        for (const [, href] of token.text.matchAll(/(?:src|href)="([^"]+)"/g)) check(href);
      }
    });
  }
});

test("README examples typecheck against the built package", t => {
  const dir = mkdtempSync(join(tmpdir(), "storyteller-readme-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(fileURLToPath(new URL("template/node_modules", root)), join(dir, "node_modules"), "dir");
  const files: string[] = [];
  for (const page of readmes) {
    const before = files.length;
    for (const token of marked.lexer(read(page))) {
      if (token.type !== "code") continue;
      assert.equal(token.lang, "ts", page);
      const file = join(dir, "example-" + files.length + ".ts");
      writeFileSync(file, token.text);
      files.push(file);
    }
    if (page === npm || page === "README.md") assert.ok(files.length > before, page);
  }
  execFileSync(process.execPath, [
    fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url)),
    "--ignoreConfig", "--noEmit", "--strict", "--skipLibCheck", "--module", "esnext",
    "--moduleResolution", "bundler", "--target", "es2024", ...files,
  ], { cwd: dir, stdio: "inherit" });
});
