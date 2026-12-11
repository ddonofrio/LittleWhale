// What create_skill writes: a new skill's SKILL.md from its name, description, and instructions, checked as
// Unsloth Studio checks a draft, and the sentences the model reads. Writing the file is `writeNewSkill`, which
// never replaces a folder that exists.
//
// Ported from Unsloth Studio, studio/backend/core/inference/skills.py (`_validate_draft`, `_render_manifest`,
// `create_skill`, `_install_new_skill`) and tools.py (`create_skill`'s result), commit 2453070, AGPL-3.0.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ERRORS, MAX_DESCRIPTION, normalizeSkillName } from "../../features/skills/discovery.mjs";

/** The largest instructions, in bytes. Unsloth Studio's `MAX_SKILL_INSTRUCTIONS_BYTES`. */
export const MAX_INSTRUCTIONS_BYTES = 256 * 1024;

/** The error texts of create_skill. From Unsloth Studio's skills.py. */
export const CREATE_ERRORS = {
  instructions: "Skill instructions must be non-empty UTF-8 text.",
  instructionsTooLarge: "Skill instructions exceed the 256 KB limit.",
  noFolder: "No skill folder is set for this harness, so a skill cannot be created.",
};

/**
 * The sentence for a name that is taken. Unsloth Studio's `SkillExistsError`.
 * @param {string} name
 * @returns {string}
 */
export function existsText(name) {
  return `Skill '${name}' already exists.`;
}

/**
 * create_skill's result. Unsloth Studio's tools.py.
 * @param {string} name
 * @param {string} path  the skill's folder
 * @returns {string}
 */
export function createdText(name, path) {
  return `Created Agent Skill '${name}' at ${path}. It is enabled and ready to use.`;
}

/**
 * A description as YAML writes it: plain when it is a plain scalar, quoted otherwise.
 * @param {string} text
 * @returns {string}
 */
function yamlScalar(text) {
  return /^[A-Za-z0-9(][^\n#'"]*$/.test(text) && !text.includes(": ") && !text.endsWith(":") ? text : JSON.stringify(text);
}

/**
 * A draft checked and its SKILL.md text. Unsloth Studio's `_validate_draft` and `_render_manifest`.
 * @param {{ name: unknown, description: unknown, instructions: unknown }} draft
 * @returns {{ ok: true, name: string, text: string } | { ok: false, error: string }}
 */
export function renderDraft({ name, description, instructions }) {
  const normalized = normalizeSkillName(name);
  if (!normalized.ok) return normalized;
  if (typeof description !== "string" || !description.trim() || description.length > MAX_DESCRIPTION) return { ok: false, error: ERRORS.description };
  if (typeof instructions !== "string" || !instructions.trim()) return { ok: false, error: CREATE_ERRORS.instructions };
  if (Buffer.byteLength(instructions.trim(), "utf8") > MAX_INSTRUCTIONS_BYTES) return { ok: false, error: CREATE_ERRORS.instructionsTooLarge };
  const text = `---\nname: ${normalized.name}\ndescription: ${yamlScalar(description.trim())}\n---\n\n${instructions.trim()}\n`;
  return { ok: true, name: normalized.name, text };
}

/**
 * Write a new skill's folder and SKILL.md in a root; fails, writing nothing, when the folder exists.
 * @param {string} root
 * @param {string} name
 * @param {string} text
 * @returns {{ ok: true, folder: string } | { ok: false, error: string }}
 */
export function writeNewSkill(root, name, text) {
  const folder = join(root, name);
  mkdirSync(root, { recursive: true });
  try {
    mkdirSync(folder);
  } catch (error) {
    if (error?.code === "EEXIST") return { ok: false, error: existsText(name) };
    throw error;
  }
  writeFileSync(join(folder, "SKILL.md"), text, { flag: "wx" });
  return { ok: true, folder };
}
