import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ERRORS, parseSkill } from "../../features/skills/discovery.mjs";
import { CREATE_ERRORS, createdText, existsText, renderDraft, writeNewSkill } from "./create.mjs";

test("a draft becomes a SKILL.md the skills feature reads back, its description quoted when YAML needs it", () => {
  const draft = renderDraft({ name: "release-notes", description: "Use when: writing notes", instructions: "\n# Notes\n\nWrite them.\n" });
  assert.equal(draft.text, '---\nname: release-notes\ndescription: "Use when: writing notes"\n---\n\n# Notes\n\nWrite them.\n');
  assert.deepEqual(parseSkill(draft.text, "release-notes").skill.description, "Use when: writing notes");
  assert.equal(renderDraft({ name: "a", description: "Plain words.", instructions: "x" }).text.split("\n")[2], "description: Plain words.");
});

test("a draft with a bad name, description, or instructions is refused with Unsloth Studio's sentence", () => {
  assert.deepEqual(renderDraft({ name: "Bad", description: "d", instructions: "x" }), { ok: false, error: ERRORS.name });
  assert.deepEqual(renderDraft({ name: "a", description: " ", instructions: "x" }), { ok: false, error: ERRORS.description });
  assert.deepEqual(renderDraft({ name: "a", description: "d", instructions: "" }), { ok: false, error: CREATE_ERRORS.instructions });
});

test("a new skill is written once; a second write of the name is refused", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lw-create-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const written = writeNewSkill(join(root, "skills"), "a", "TEXT");
  assert.deepEqual(written, { ok: true, folder: join(root, "skills", "a") });
  assert.equal(await readFile(join(root, "skills", "a", "SKILL.md"), "utf8"), "TEXT");
  assert.deepEqual(writeNewSkill(join(root, "skills"), "a", "OTHER"), { ok: false, error: existsText("a") });
  assert.equal(await readFile(join(root, "skills", "a", "SKILL.md"), "utf8"), "TEXT");
  assert.equal(createdText("a", "/x/a"), "Created Agent Skill 'a' at /x/a. It is enabled and ready to use.");
});
