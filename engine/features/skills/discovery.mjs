// Skill discovery: where skills are, which of two skills of one name wins, and what a SKILL.md says. A skill is a
// folder holding a SKILL.md, or a flat `<name>.md` file in a root, whose YAML front matter gives `name` and
// `description`. Roots are read in order, by the engine (never by an agent): a root in the user's home is
// engine-private. Discovery reads the disk each time it is called, so a skill edited on disk shows at the next
// step. It decides nothing about prompts or tools: catalog.mjs, mentions.mjs, and loading.mjs do.
//
// The validation rules and their texts are ported from Unsloth Studio, studio/backend/core/inference/skills.py
// (`_normalize_skill_name`, `_parse_skill_markdown`, `_candidate_dirs`, `_discover`), commit 2453070, AGPL-3.0.
// The flat `<name>.md` form is DeepSeek Harness's (packages/skill/skill-filesystem, MIT); a skill without a
// description stays loadable but is not listed, as Kilo Code does (packages/opencode/src/skill/index.ts `fmt`,
// commit 7c44bcc, MIT).
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

/** The largest SKILL.md read, in bytes. Unsloth Studio's `MAX_SKILL_MD_BYTES`. */
export const MAX_SKILL_MD_BYTES = 512 * 1024;

/** The most entries a root may hold. Unsloth Studio's `MAX_SKILLS_PER_ROOT`. */
export const MAX_SKILLS_PER_ROOT = 1000;

/** The longest description, in characters. Unsloth Studio's `_parse_skill_markdown`. */
export const MAX_DESCRIPTION = 1024;

/** The longest `allowed-tools`, in characters. Unsloth Studio's `_parse_skill_markdown`. */
export const MAX_ALLOWED_TOOLS = 1024;

/** Names Windows refuses as a file name. Unsloth Studio's `_WINDOWS_RESERVED_STEMS`. */
const WINDOWS_RESERVED = new Set(["con", "prn", "aux", "nul", ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`)]);

/** The error texts of a skill that cannot be read. From Unsloth Studio's skills.py. */
export const ERRORS = {
  name: "Skill name must be 1-64 lowercase letters, numbers, or single hyphens.",
  reservedName: "Skill name cannot use a Windows reserved device name.",
  description: "Skill description must be 1-1024 characters.",
  allowedTools: "Skill allowed-tools must be a space-separated string of at most 1024 characters.",
  tooLarge: "SKILL.md exceeds the 512 KB limit.",
  noFrontMatter: "SKILL.md must start with YAML frontmatter.",
  unclosed: "SKILL.md YAML frontmatter is not closed.",
  invalidYaml: "SKILL.md contains invalid YAML frontmatter.",
  missingManifest: "Skill directory must contain a regular SKILL.md file.",
  unsafe: "Skill directory is missing or unsafe.",
  tooMany: `Agent Skills directory exceeds the ${MAX_SKILLS_PER_ROOT}-entry limit.`,
};

/**
 * The sentence for a skill whose name differs from its folder. From Unsloth Studio's `_parse_skill_markdown`.
 * @param {string} name
 * @param {string} parent
 * @returns {string}
 */
export function nameMismatchText(name, parent) {
  return `Skill name '${name}' must match its parent directory '${parent}'.`;
}

/**
 * A skill name normalized, or null when it is not one: 1-64 lowercase letters, digits, and single hyphens, not
 * starting or ending with a hyphen. Unsloth Studio's `_normalize_skill_name`.
 * @param {unknown} name
 * @returns {{ ok: true, name: string } | { ok: false, error: string }}
 */
export function normalizeSkillName(name) {
  if (typeof name !== "string" || !name.trim()) return { ok: false, error: ERRORS.name };
  const normalized = name.trim().normalize("NFKC");
  if (normalized.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)) return { ok: false, error: ERRORS.name };
  if (WINDOWS_RESERVED.has(normalized)) return { ok: false, error: ERRORS.reservedName };
  return { ok: true, name: normalized };
}

/**
 * The value of a YAML scalar as written after `key:`: quotes removed, a trailing comment dropped.
 * @param {string} raw
 * @returns {string}
 */
function scalar(raw) {
  const text = raw.trim();
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text.replace(/\s+#.*$/, ""));
    } catch {
      return text.slice(1, text.lastIndexOf('"') > 0 ? text.lastIndexOf('"') : undefined);
    }
  }
  if (text.startsWith("'")) {
    const end = text.lastIndexOf("'");
    return (end > 0 ? text.slice(1, end) : text.slice(1)).replaceAll("''", "'");
  }
  return text.replace(/\s+#.*$/, "");
}

/**
 * The front matter of a SKILL.md, read as the subset of YAML skills use: `key: value` lines (a value may hold
 * colons, as Unsloth Studio's repair allows), quoted values, `|` and `>` blocks, and one level of nested `key:`
 * mapping or `- item` list.
 * @param {string} text  the lines between the two `---`
 * @returns {Record<string, unknown>}
 */
export function parseFrontMatter(text) {
  const lines = text.split(/\r?\n/);
  const out = {};
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*)|\s*)$/.exec(line);
    if (!match) throw new Error(ERRORS.invalidYaml);
    const [, key, rest = ""] = match;
    const indented = [];
    while (index + 1 < lines.length && (/^\s+\S/.test(lines[index + 1]) || !lines[index + 1].trim())) indented.push(lines[++index]);
    while (indented.length && !indented.at(-1).trim()) indented.pop();
    const value = rest.trim();
    if (value === "|" || value === ">" || value === "|-" || value === ">-") {
      const width = Math.min(...indented.filter((item) => item.trim()).map((item) => item.length - item.trimStart().length));
      const body = indented.map((item) => item.slice(width));
      out[key] = value.startsWith("|") ? body.join("\n") : body.join(" ").replace(/\s+/g, " ").trim();
    } else if (value) {
      out[key] = [scalar(value), ...indented.map((item) => item.trim())].filter(Boolean).join(" ");
    } else if (indented.length && indented.every((item) => !item.trim() || item.trim().startsWith("- "))) {
      out[key] = indented.filter((item) => item.trim()).map((item) => scalar(item.trim().slice(2)));
    } else if (indented.length) {
      out[key] = parseFrontMatter(indented.map((item) => item.trimStart()).join("\n"));
    } else {
      out[key] = null;
    }
  }
  return out;
}

/**
 * A SKILL.md split into its front matter and its body. Unsloth Studio's `_split_skill_markdown`.
 * @param {string} text
 * @returns {{ ok: true, frontMatter: Record<string, unknown>, body: string } | { ok: false, error: string }}
 */
export function splitSkillMarkdown(text) {
  const clean = text.replace(/^﻿/, "");
  const lines = clean.split(/(?<=\n)/);
  if (!lines.length || lines[0].trim() !== "---") return { ok: false, error: ERRORS.noFrontMatter };
  const closing = lines.findIndex((line, index) => index > 0 && line.replace(/\s+$/, "") === "---");
  if (closing < 0) return { ok: false, error: ERRORS.unclosed };
  let frontMatter;
  try {
    frontMatter = parseFrontMatter(lines.slice(1, closing).join(""));
  } catch {
    return { ok: false, error: ERRORS.invalidYaml };
  }
  return { ok: true, frontMatter, body: lines.slice(closing + 1).join("") };
}

/**
 * What a SKILL.md declares, checked as Unsloth Studio checks it, except that a missing description is allowed
 * (the skill is then left out of the catalog, as Kilo Code leaves it out).
 * @param {string} text
 * @param {string | null} parent  the folder's (or flat file's) name the skill's name must equal; null to skip
 * @returns {{ ok: true, skill: { name: string, description: string, allowedTools: string | null, body: string } } | { ok: false, error: string }}
 */
export function parseSkill(text, parent) {
  if (Buffer.byteLength(text, "utf8") > MAX_SKILL_MD_BYTES) return { ok: false, error: ERRORS.tooLarge };
  const split = splitSkillMarkdown(text);
  if (!split.ok) return split;
  const { frontMatter, body } = split;
  const name = normalizeSkillName(frontMatter.name);
  if (!name.ok) return name;
  if (parent !== null && name.name !== parent) return { ok: false, error: nameMismatchText(name.name, parent) };
  const description = frontMatter.description;
  if (description !== undefined && description !== null && (typeof description !== "string" || description.length > MAX_DESCRIPTION)) return { ok: false, error: ERRORS.description };
  const allowed = frontMatter["allowed-tools"];
  if (allowed !== undefined && allowed !== null && (typeof allowed !== "string" || allowed.length > MAX_ALLOWED_TOOLS)) return { ok: false, error: ERRORS.allowedTools };
  return { ok: true, skill: { name: name.name, description: typeof description === "string" ? description.trim() : "", allowedTools: typeof allowed === "string" ? allowed : null, body } };
}

/**
 * A root as written resolved to a folder: `~` is the user's home, `<home>` the engine's home, a relative path is
 * inside the environment folder.
 * @param {string} root
 * @param {{ environment: string, home: string, user?: string }} places
 * @returns {string}
 */
export function resolveRoot(root, { environment, home, user = homedir() }) {
  const text = String(root).trim();
  if (text === "~") return user;
  if (text.startsWith("~/")) return resolve(user, text.slice(2));
  if (text === "<home>") return home;
  if (text.startsWith("<home>/")) return resolve(home, text.slice("<home>/".length));
  return isAbsolute(text) ? resolve(text) : resolve(environment, text);
}

/** The duplicate rules: which of two skills of one name wins. */
export const DUPLICATE_RULES = ["first-wins", "last-wins"];

/** Whether a path exists as a folder, following links. */
function isFolder(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Whether a path is a file, following links. */
function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * The candidates of one root, sorted by name: folders (a link is followed once), and flat `.md` files. Hidden
 * entries are skipped. Unsloth Studio's `_candidate_dirs`, with DeepSeek Harness's flat files.
 * @param {string} root
 * @returns {{ entries: { path: string, name: string, flat: boolean }[] } | { error: string }}
 */
export function candidatesOf(root) {
  let names;
  try {
    if (!isFolder(root)) return { entries: [] };
    names = readdirSync(root).sort();
  } catch {
    return { entries: [] };
  }
  const entries = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const path = join(root, name);
    if (isFolder(path)) entries.push({ path, name, flat: false });
    else if (name.endsWith(".md") && name !== "README.md" && isFile(path)) entries.push({ path, name: name.slice(0, -3), flat: true });
  }
  if (entries.length > MAX_SKILLS_PER_ROOT) return { error: ERRORS.tooMany };
  return { entries };
}

/**
 * One candidate read: its SKILL.md (or flat file) parsed and checked.
 * @param {{ path: string, name: string, flat: boolean }} candidate
 * @returns {{ ok: true, skill: object } | { ok: false, error: string }}
 */
export function readCandidate(candidate) {
  let folder = null;
  let file;
  if (candidate.flat) {
    file = candidate.path;
  } else {
    try {
      folder = realpathSync(candidate.path);
    } catch {
      return { ok: false, error: ERRORS.unsafe };
    }
    file = join(folder, "SKILL.md");
    try {
      if (lstatSync(file).isSymbolicLink() || !statSync(file).isFile()) return { ok: false, error: ERRORS.missingManifest };
    } catch {
      return { ok: false, error: ERRORS.missingManifest };
    }
  }
  let text;
  try {
    if (statSync(file).size > MAX_SKILL_MD_BYTES) return { ok: false, error: ERRORS.tooLarge };
    text = readFileSync(file, "utf8");
  } catch {
    return { ok: false, error: ERRORS.unsafe };
  }
  const parsed = parseSkill(text, candidate.name);
  if (!parsed.ok) return parsed;
  return { ok: true, skill: { ...parsed.skill, folder, file, text } };
}

/**
 * @typedef {{ name: string, description: string, allowedTools: string | null, body: string, text: string, folder: string | null, file: string, root: string }} Skill
 * @typedef {{ skills: Skill[], shadowed: { name: string, root: string, by: string }[], invalid: { path: string, error: string }[] }} Discovery
 */

/**
 * Every skill of the roots, in order, with the duplicate rule applied. A skill another of the same name wins over
 * is reported shadowed; a candidate that cannot be read is reported invalid with Unsloth Studio's sentence. The
 * skills keep the order of the roots that won them and, inside a root, the order of names.
 * @param {string[]} roots  absolute folders, in order
 * @param {string} rule  `first-wins` or `last-wins`
 * @param {(candidate: { path: string, name: string, flat: boolean }) => ReturnType<typeof readCandidate>} [read]
 * @returns {Discovery}
 */
export function discoverSkills(roots, rule = "first-wins", read = readCandidate) {
  /** @type {Map<string, Skill>} */
  const chosen = new Map();
  const shadowed = [];
  const invalid = [];
  for (const root of roots) {
    const found = candidatesOf(root);
    if (found.error) {
      invalid.push({ path: root, error: found.error });
      continue;
    }
    for (const candidate of found.entries) {
      const result = read(candidate);
      if (!result.ok) {
        // A plain folder of other files in a root is not a skill; only a folder with a SKILL.md, or a .md file, is.
        if (!candidate.flat && result.error === ERRORS.missingManifest) continue;
        invalid.push({ path: candidate.path, error: result.error });
        continue;
      }
      const skill = { ...result.skill, root };
      const earlier = chosen.get(skill.name);
      if (!earlier) {
        chosen.set(skill.name, skill);
      } else if (rule === "last-wins") {
        shadowed.push({ name: skill.name, root: earlier.root, by: root });
        chosen.delete(skill.name);
        chosen.set(skill.name, skill);
      } else {
        shadowed.push({ name: skill.name, root, by: earlier.root });
      }
    }
  }
  return { skills: [...chosen.values()], shadowed, invalid };
}

/**
 * The sentence a client is told of a skill another of the same name hides.
 * @param {{ name: string, root: string, by: string }} entry
 * @returns {string}
 */
export function shadowedText(entry) {
  return `The skill ${entry.name} in ${entry.root} is hidden by the skill of the same name in ${entry.by}.`;
}

/**
 * The sentence a client is told of a skill that cannot be read.
 * @param {{ path: string, error: string }} entry
 * @returns {string}
 */
export function invalidText(entry) {
  return `The skill at ${entry.path} was not loaded: ${entry.error}`;
}
