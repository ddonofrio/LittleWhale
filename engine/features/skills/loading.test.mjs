import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { baseFolderFor, bodyOf, continuationText, listSkillFiles, LOAD_ERRORS, loadSkill, normalizeResource, pageOf, resourceNotFoundText, skillContentText } from "./loading.mjs";

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), "lw-skill-load-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("a resource path stays inside the skill's folder; an empty one is SKILL.md", () => {
  assert.deepEqual(normalizeResource(undefined), { ok: true, path: "SKILL.md" });
  assert.deepEqual(normalizeResource(" docs\\a.md "), { ok: true, path: "docs/a.md" });
  for (const bad of ["../x", "/etc/hosts", "a/./b", "C:/x", "a/b.", "a|b", 4]) assert.deepEqual(normalizeResource(bad), { ok: false, error: LOAD_ERRORS.outside });
});

test("a page gives its range and, when the text goes on, the call that reads the next one", () => {
  const text = "x".repeat(20000);
  const page = pageOf({ name: "big", resource: "SKILL.md", text, offset: 0, pageChars: 8000 });
  assert.equal(page.end, 8000);
  assert.ok(page.text.startsWith("Skill: big\nResource: SKILL.md\nCharacters: 0-8000 of 20000\n\n"));
  assert.ok(page.text.endsWith(`\n\n${continuationText("big", "SKILL.md", 8000)}`));
  assert.equal(continuationText("big", "SKILL.md", 8000), 'Resource continues. Call skill again with name="big", resource="SKILL.md", offset=8000.');
  assert.equal(pageOf({ name: "big", resource: "SKILL.md", text, offset: 16000, pageChars: 8000 }).text.includes("Resource continues"), false);
  assert.deepEqual(pageOf({ name: "big", resource: "SKILL.md", text, offset: 20001, pageChars: 8000 }), { ok: false, error: LOAD_ERRORS.pastEnd });
});

test("a whole skill is DeepSeek Harness's skill_content block with its base folder", () => {
  assert.equal(skillContentText({ name: "a", base: "/env/a", body: "Do it." }), [
    '<skill_content name="a">', "<skill_resources>", "Base directory for this skill: /env/a",
    "Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.",
    "</skill_resources>", "", "<skill_instructions>", "Do it.", "</skill_instructions>", "</skill_content>",
  ].join("\n"));
  assert.equal(bodyOf("---\nname: a\n---\n\nDo it.\n"), "Do it.");
});

test("a missing resource is answered with the files the skill's folder holds, links and hidden files left out", async (t) => {
  const skill = await folder(t);
  await mkdir(join(skill, "scripts"));
  await writeFile(join(skill, "SKILL.md"), "---\nname: s\n---\nx");
  await writeFile(join(skill, "scripts", "run.sh"), "echo");
  await writeFile(join(skill, ".secret"), "no");
  await symlink("/etc/hosts", join(skill, "hosts"));
  assert.deepEqual(listSkillFiles(skill), ["SKILL.md", "scripts/run.sh"]);
  assert.equal(resourceNotFoundText("guide.md", ["SKILL.md"]), "Skill resource 'guide.md' was not found in the skill's folder. Chat attachments are not skill resources. Files in this skill: SKILL.md.");
  const result = loadSkill({ skill: { name: "s", text: "---\nname: s\n---\nx", folder: skill }, resource: "guide.md", pageChars: 100, environment: "/env" });
  assert.deepEqual(result, { ok: false, error: resourceNotFoundText("guide.md", ["SKILL.md", "scripts/run.sh"]) });
  assert.deepEqual(loadSkill({ skill: { name: "s", text: "x", folder: skill }, resource: "hosts", pageChars: 100, environment: "/env" }), { ok: false, error: LOAD_ERRORS.outside });
});

test("a skill outside the environment has its files copied into .littlewhale/skills/<name>, which becomes its base folder", async (t) => {
  const skill = await folder(t);
  const environment = await folder(t);
  await mkdir(join(skill, "scripts"));
  await writeFile(join(skill, "SKILL.md"), "---\nname: s\n---\nRun scripts/run.sh.");
  await writeFile(join(skill, "scripts", "run.sh"), "echo hi");
  const base = baseFolderFor({ name: "s", folder: skill }, environment);
  assert.equal(base, join(environment, ".littlewhale", "skills", "s"));
  assert.equal(await readFile(join(base, "scripts", "run.sh"), "utf8"), "echo hi");
  assert.equal(baseFolderFor({ name: "s", folder: join(environment, "inside") }, environment), join(environment, "inside"));
  assert.equal(baseFolderFor({ name: "s", folder: null }, environment), null);
});

test("loading pages a skill's instructions: the first page in the block, later ones by offset", async (t) => {
  const environment = await folder(t);
  const text = `---\nname: big\n---\n${"y".repeat(12000)}`;
  const first = loadSkill({ skill: { name: "big", text, folder: null }, pageChars: 8000, environment });
  assert.ok(first.text.includes(`<skill_instructions>\n${"y".repeat(8000)}\n</skill_instructions>`));
  assert.ok(first.text.endsWith(continuationText("big", "SKILL.md", 8000)));
  const second = loadSkill({ skill: { name: "big", text, folder: null }, offset: 8000, pageChars: 8000, environment });
  assert.ok(second.text.startsWith("Skill: big\nResource: SKILL.md\nCharacters: 8000-12000 of 12000"));
  assert.equal(loadSkill({ skill: { name: "big", text, folder: null }, pageChars: null, environment }).text.includes("Resource continues"), false);
  assert.deepEqual(loadSkill({ skill: { name: "big", text, folder: null }, resource: "x.md", pageChars: null, environment }), { ok: false, error: LOAD_ERRORS.noFolder });
});
