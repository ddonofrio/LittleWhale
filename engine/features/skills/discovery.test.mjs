import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discoverSkills, ERRORS, nameMismatchText, normalizeSkillName, parseFrontMatter, parseSkill, resolveRoot, shadowedText, splitSkillMarkdown } from "./discovery.mjs";

const skill = (name, description = `Does ${name}.`, extra = "") => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\nBody of ${name}.\n`;

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), "lw-skills-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function put(root, path, text) {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), text);
}

test("a skill name is 1-64 lowercase letters, digits, and single hyphens, and not a Windows device name", () => {
  assert.deepEqual(normalizeSkillName(" pdf-tools "), { ok: true, name: "pdf-tools" });
  for (const bad of ["PDF", "-a", "a-", "a--b", "a_b", "", "x".repeat(65), 3]) assert.deepEqual(normalizeSkillName(bad), { ok: false, error: ERRORS.name });
  assert.deepEqual(normalizeSkillName("con"), { ok: false, error: ERRORS.reservedName });
});

test("front matter takes plain, quoted, colon-holding, block, list, and nested values", () => {
  const parsed = parseFrontMatter(['name: a', 'description: Use when: the user asks', 'quoted: "x: y"', "single: 'it''s'", "block: |", "  one", "  two", "folded: >", "  one", "  two", "list:", "  - a", "  - b", "metadata:", "  owner: me"].join("\n"));
  assert.deepEqual(parsed, { name: "a", description: "Use when: the user asks", quoted: "x: y", single: "it's", block: "one\ntwo", folded: "one two", list: ["a", "b"], metadata: { owner: "me" } });
});

test("a SKILL.md must open and close its front matter", () => {
  assert.deepEqual(splitSkillMarkdown("# no"), { ok: false, error: ERRORS.noFrontMatter });
  assert.deepEqual(splitSkillMarkdown("---\nname: a\n"), { ok: false, error: ERRORS.unclosed });
  assert.equal(splitSkillMarkdown("---\nname: a\n---\nbody").body, "body");
});

test("a skill's name must match its folder, its description is at most 1024 characters, and allowed-tools is kept as written", () => {
  assert.deepEqual(parseSkill(skill("a"), "b"), { ok: false, error: nameMismatchText("a", "b") });
  assert.deepEqual(parseSkill(skill("a", "x".repeat(1025)), "a"), { ok: false, error: ERRORS.description });
  const parsed = parseSkill(skill("a", "Does a.", "allowed-tools: bash\n"), "a");
  assert.equal(parsed.skill.allowedTools, "bash");
  assert.equal(parseSkill("---\nname: a\n---\nbody", "a").skill.description, "");
});

test("a root resolves ~ to the user's home, <home> to the engine's, and a relative path inside the environment", () => {
  const places = { environment: "/env", home: "/engine", user: "/me" };
  assert.equal(resolveRoot("~/.agents/skills", places), "/me/.agents/skills");
  assert.equal(resolveRoot("<home>/skills", places), "/engine/skills");
  assert.equal(resolveRoot(".agents/skills", places), "/env/.agents/skills");
  assert.equal(resolveRoot("/abs", places), "/abs");
});

test("first-wins keeps the first root's skill and reports the later one hidden; last-wins keeps the later one", async (t) => {
  const base = await folder(t);
  await put(base, "one/foo/SKILL.md", skill("foo", "First foo."));
  await put(base, "two/foo/SKILL.md", skill("foo", "Second foo."));
  await put(base, "two/bar.md", skill("bar"));
  const roots = [join(base, "one"), join(base, "two")];
  const first = discoverSkills(roots, "first-wins");
  assert.deepEqual(first.skills.map((item) => [item.name, item.description]), [["foo", "First foo."], ["bar", "Does bar."]]);
  assert.deepEqual(first.shadowed, [{ name: "foo", root: roots[1], by: roots[0] }]);
  assert.equal(shadowedText(first.shadowed[0]), `The skill foo in ${roots[1]} is hidden by the skill of the same name in ${roots[0]}.`);
  const last = discoverSkills(roots, "last-wins");
  assert.deepEqual(last.skills.map((item) => [item.name, item.description]), [["bar", "Does bar."], ["foo", "Second foo."]]);
  assert.deepEqual(last.shadowed, [{ name: "foo", root: roots[0], by: roots[1] }]);
});

test("discovery skips hidden entries and plain folders, follows a linked skill folder, and reports a broken skill", async (t) => {
  const base = await folder(t);
  await put(base, "root/.hidden/SKILL.md", skill("hidden"));
  await put(base, "root/notes/readme.txt", "not a skill");
  await put(base, "root/bad/SKILL.md", skill("other"));
  await put(base, "elsewhere/linked/SKILL.md", skill("linked"));
  await symlink(join(base, "elsewhere", "linked"), join(base, "root", "linked"));
  const found = discoverSkills([join(base, "root"), join(base, "missing")]);
  assert.deepEqual(found.skills.map((item) => item.name), ["linked"]);
  assert.deepEqual(found.invalid, [{ path: join(base, "root", "bad"), error: nameMismatchText("other", "bad") }]);
});
