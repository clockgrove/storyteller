import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const json = (path: string) => JSON.parse(read(path));
function directories(path: string) {
  return readdirSync(new URL(path, root), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
}

const skills = directories("skills");

test("Storyteller plugin and package expose the same skills", () => {
  const manifest = json(".claude-plugin/plugin.json");
  const marketplace = json(".claude-plugin/marketplace.json");
  assert.equal(manifest.name, "storyteller");
  assert.equal(marketplace.name, "clockgrove");
  assert.equal(marketplace.plugins.length, 1);
  assert.equal(marketplace.plugins[0].source, "./");
  assert.equal(marketplace.plugins[0].name, manifest.name);
  assert.deepEqual(skills, ["storyteller-diagnose", "storyteller-eve", "storyteller-setup"]);
  const pkg = json("packages/storyteller/package.json");
  assert.deepEqual(pkg.files, ["dist", "skills"]);
  assert.ok(pkg.scripts.prepack.includes("../../skills"));
});

test("short skills link to guide sections and quote their commands and code", () => {
  const guides = new Map(["template", "packages/storyteller"].map(dir => [
    "https://github.com/clockgrove/storyteller/blob/main/" + dir + "/README.md",
    read(dir + "/README.md"),
  ]));
  for (const skill of skills) {
    const text = read(`skills/${skill}/SKILL.md`);
    const parts = text.split(/^---\n/m);
    assert.equal(parts.length, 3, skill);
    assert.equal(parts[0], "");
    const { name, description } = parse(parts[1]);
    assert.equal(name, skill);
    assert.equal(typeof description, "string");
    assert.match(description, /.+\. Skip .+/);
    const body = parts[2].trim();
    assert.ok(body.startsWith("# ") && body.split(/\s+/).length <= 450, skill);
    assert.match(body, /never [^.]*chat/i);
    assert.doesNotMatch(text, /media[_ ]desk/i);

    const links = [...body.matchAll(/\]\(([^)]+)\)/g)];
    assert.ok(links.length > 0, skill);
    const linked = links.map(([, url]) => {
      const [page, section] = url.split("#");
      const guide = guides.get(page);
      assert.ok(guide, url);
      const headings = [...guide.matchAll(/^#+ (.+)$/gm)];
      assert.ok(headings.some(([, title]) => title.toLowerCase().replaceAll(",", "").replaceAll(" ", "-") === section), url);
      return guide;
    });
    for (const [, block, inline] of body.matchAll(/```\w+\n([\s\S]*?)\n```|`([^`\n]+)`/g)) {
      const snippet = block ?? inline;
      assert.ok(linked.some(guide => guide.includes(snippet)), snippet);
    }
  }
});

test("Claude cases grade every skill and reject near misses without a model", () => {
  const prompts = new Set<string>();
  const counts = new Map(skills.map(name => [name, 0]));
  let misses = 0;
  for (const name of directories("evals").filter(dir => dir !== "results")) {
    const data = parse(read(`evals/${name}/case.yaml`));
    const prompt = data.execution.prompt;
    assert.equal(typeof prompt, "string");
    assert.ok(prompt.trim() && !prompts.has(prompt), name);
    prompts.add(prompt);
    const [selection, answer] = data.graders;
    const route = { name: "selection", type: "tool_used", tool: "Skill" };
    const graders = [];
    if (selection.max === 0) {
      graders.push({ ...route, min: 0, max: 0, arm: "both" });
      misses++;
    } else {
      assert.equal(typeof selection.input_match, "string");
      const match = new RegExp(selection.input_match);
      const matches = (skill: string) => match.test(JSON.stringify({ skill: "storyteller:" + skill }));
      const targets = skills.filter(matches);
      assert.equal(targets.length, 1, name);
      assert.ok(!matches("unrelated"), name);
      const target = targets[0];
      counts.set(target, counts.get(target)! + 1);
      graders.push({ ...route, input_match: selection.input_match, min: 1 });
      assert.equal(typeof answer.pattern, "string");
      const check = new RegExp(answer.pattern, "i");
      assert.ok(!check.test("") && !check.test("I don't know."), name);
      graders.push({ name: "answer", type: "regex", target: "last_message", flags: "i", pattern: answer.pattern });
    }
    assert.deepEqual(data, { schema_version: "1.1", name, execution: { prompt }, graders }, name);
  }
  assert.equal(prompts.size, 20);
  assert.equal(misses, 10);
  for (const [skill, count] of counts) assert.ok(count >= 2, skill);
});
