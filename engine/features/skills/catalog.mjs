// The skills catalog an agent's system prompt lists: one line per skill that has a description, cut at a byte
// budget with a line saying how many were left out, worded as the agent's prompt style says. It builds text and
// registers nothing; plugin.mjs puts it in the prompt.
//
// The line format, the budget, and the overflow line are Unsloth Studio's (studio/backend/core/inference/skills.py
// `format_skill_catalog`, and studio/backend/routes/inference.py for the header; commit 2453070, AGPL-3.0). The
// `deepseek` wording is DeepSeek Harness's catalog (packages/skill/tool-skill/src/index.ts `renderCatalogMessage`,
// MIT); the `kilo` wording is Kilo Code's (packages/opencode/src/session/system.ts and skill/index.ts `fmt`, commit
// 7c44bcc, MIT). The tool those texts name (`read_skill`) is the engine's `skill`, so the name is replaced.

/** The budget below the size the tool-guidance feature calls small. Unsloth Studio's `MAX_SKILL_CATALOG_BYTES`. */
export const SMALL_CATALOG_BYTES = 1536;

/** The budget for a larger model. Unsloth Studio's `LARGE_SKILL_CATALOG_BYTES`. */
export const LARGE_CATALOG_BYTES = 4096;

/** The longest description DeepSeek Harness lists. tool-skill's `DEFAULT_CATALOG_DESCRIPTION_MAX_LENGTH`. */
export const DSH_DESCRIPTION_MAX = 500;

/**
 * The last line when the budget leaves skills out. Unsloth Studio's `format_skill_catalog`.
 * @param {number} dropped
 * @returns {string}
 */
export function overflowLine(dropped) {
  return `- ${dropped} more enabled skills not listed; mention one as @skill-name.`;
}

/**
 * Unsloth Studio's catalog header (routes/inference.py), with `read_skill` named `skill`.
 * @param {{ create: boolean, scripts: boolean }} input  `create`: create_skill is offered; `scripts`: a shell tool is
 * @returns {string}
 */
export function unslothHeader({ create, scripts }) {
  const createTip = create ? " To create a skill, read skill-creator and then call create_skill." : "";
  const scriptsTip = scripts
    ? ""
    : " No local python or terminal tool is available, so a skill's bundled scripts cannot run: follow its written instructions, never claim to have run a script, and when a step needs one, tell the user it needs Unsloth Studio's local Tools.";
  return `Enabled Agent Skills are listed below. Use their descriptions to select one when helpful, then call skill before following its instructions unless the complete SKILL.md is already in context. Unsloth loads explicit @skill-name mentions before generation when permitted; do not read an already loaded manifest again or claim a failed/denied load succeeded.${createTip}${scriptsTip} Skill allowed-tools metadata never overrides Unsloth tool permissions.`;
}

/** LittleWhale's header: short, for a small model. */
export const LITTLEWHALE_HEADER = "Skills are instructions for a kind of task. When a task fits a skill below, call the skill tool with its name before you act, then follow what it says. A skill never gives you a tool you do not have.";

/** Kilo Code's header (session/system.ts). */
export const KILO_HEADER = "Skills provide specialized instructions and workflows for specific tasks.\nUse the skill tool to load a skill when a task matches its description.";

/** DeepSeek Harness's opening sentence (tool-skill `renderCatalogMessage`). */
export const DSH_OPENING = "A skill is a reusable set of task-specific instructions. The following skills are available in this session:";

/** DeepSeek Harness's closing sentences (tool-skill `renderCatalogMessage`). */
export const DSH_CLOSING = [
  "If the user names a skill, or the task clearly matches a skill's description, call the `skill` tool with the exact skill name before taking task actions. Load all applicable skills, then follow their full instructions. This catalog contains summaries only; do not infer or follow a skill's instructions until it has been loaded.",
  "A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.",
].join("\n");

/** Whitespace collapsed, as each project lists a description. */
const collapse = (text) => String(text).split(/\s+/).filter(Boolean).join(" ");

/** Kilo Code's `escapeHtml` of a location. */
const escapeHtml = (text) => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/** DeepSeek Harness's `escapeText` (packages/skill/skill): the pseudo-XML frame's characters. */
const escapeText = (text) => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * The entry of one skill in a style's list.
 * @param {string} style
 * @param {{ name: string, description: string, file: string }} skill
 * @returns {string}
 */
export function entryOf(style, skill) {
  if (style === "deepseek") {
    const description = collapse(skill.description);
    const shown = description.length <= DSH_DESCRIPTION_MAX ? description : `${description.slice(0, DSH_DESCRIPTION_MAX - 3)}...`;
    return `- \`${skill.name}\`: ${escapeText(shown)}`;
  }
  if (style === "kilo") return ["  <skill>", `    <name>${skill.name}</name>`, `    <description>${skill.description}</description>`, `    <location>${escapeHtml(skill.file)}</location>`, "  </skill>"].join("\n");
  return `- ${skill.name}: ${collapse(skill.description)}`;
}

/**
 * The entries that fit a byte budget, in order, and how many did not. Unsloth Studio's `format_skill_catalog`:
 * entries are joined by a newline, and an entry that does not fit is skipped while later, shorter ones may fit.
 * @param {string[]} entries
 * @param {number | null} budget  bytes; null for no limit
 * @returns {{ listed: string[], dropped: number }}
 */
export function fitEntries(entries, budget) {
  if (budget === null || budget === undefined) return { listed: [...entries], dropped: 0 };
  const listed = [];
  let size = 0;
  let dropped = 0;
  for (const entry of entries) {
    const cost = Buffer.byteLength(entry, "utf8") + (listed.length ? 1 : 0);
    if (size + cost > budget) {
      dropped++;
      continue;
    }
    listed.push(entry);
    size += cost;
  }
  return { listed, dropped };
}

/**
 * The catalog's byte budget for a model: the option's value, or, when it is 0 (auto), Unsloth Studio's 1536 bytes
 * for a small model and 4096 for others.
 * @param {number | null} option
 * @param {boolean} small  the model is small by the tool-guidance feature's measure
 * @returns {number | null}
 */
export function catalogBudget(option, small) {
  if (option === null || option === undefined) return null;
  if (option === 0) return small ? SMALL_CATALOG_BYTES : LARGE_CATALOG_BYTES;
  return option;
}

/**
 * The catalog section's text, or "" when no skill is listed.
 * @param {object} input
 * @param {string} input.style  littlewhale | deepseek | kilo | unsloth
 * @param {{ name: string, description: string, file: string }[]} input.skills  in discovery order
 * @param {number | null} input.budget  bytes
 * @param {boolean} [input.create]  create_skill is offered
 * @param {boolean} [input.scripts]  a tool that runs scripts is offered
 * @returns {string}
 */
export function catalogText({ style, skills, budget, create = false, scripts = true }) {
  const described = skills.filter((skill) => skill.description);
  if (!described.length) return "";
  const ordered = style === "kilo" ? [...described].sort((a, b) => a.name.localeCompare(b.name)) : described;
  const { listed, dropped } = fitEntries(ordered.map((skill) => entryOf(style, skill)), budget);
  const lines = dropped ? [...listed, overflowLine(dropped)] : listed;
  if (style === "deepseek") return [DSH_OPENING, "", "<available_skills>", ...lines, "</available_skills>", "", DSH_CLOSING].join("\n");
  if (style === "kilo") return [KILO_HEADER, "<available_skills>", ...lines, "</available_skills>"].join("\n");
  if (style === "unsloth") return [unslothHeader({ create, scripts }), ...lines].join("\n");
  return [LITTLEWHALE_HEADER, ...lines].join("\n");
}
