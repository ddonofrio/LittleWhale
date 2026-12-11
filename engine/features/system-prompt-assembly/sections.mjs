// The sections of an agent's system prompt that LittleWhale's prompt features register, and the order they take.
// Each section is registered with DeepSeek Harness's prompt registry (`ctx.systemPrompt.section`) in the agent's
// preset scope, under a name from `SECTIONS` and at the order DeepSeek Harness's own numbering gives it. The
// system-prompt-assembly feature then places every section, DeepSeek Harness's own included, into a slot, and
// orders the slots as the agent's `sectionOrder` says (`placedOrder`). This module is the seam later features use:
// skills and memory register their sections with `registerSection(ctx, "skills" | "memory", text)` and land where
// each order puts them. It holds names, numbers, and pure functions; it registers nothing by itself.

/** DeepSeek Harness's persona sections (packages/core/system-prompt/src/index.ts, PERSONA_PREFIX_SECTION and PERSONA_SUFFIX_SECTION). */
export const PERSONA_PREFIX = "deployment:persona-prefix";
export const PERSONA_SUFFIX = "deployment:persona-suffix";

/** DeepSeek Harness's harness identity section (packages/core/system-prompt/src/index.ts, `harness:identity`). */
export const HARNESS_IDENTITY = "harness:identity";

/**
 * The sections LittleWhale's prompt features register, by slot: the name each takes and its order in DeepSeek
 * Harness's numbering (packages/core/system-prompt/src/index.ts, SECTION_ORDERS), which is the `deepseek` order.
 * `skills` and `memory` are kept for the skills and memory features.
 */
export const SECTIONS = {
  date: { name: "littlewhale:date", order: -2000 },
  identity: { name: "littlewhale:identity", order: -1000 },
  environment: { name: "littlewhale:environment", order: 50 },
  references: { name: "littlewhale:references", order: 60 },
  instructions: { name: "littlewhale:instructions", order: 100 },
  toolGuidance: { name: "littlewhale:tool-guidance", order: 950 },
  skills: { name: "littlewhale:skills", order: 3200 },
  memory: { name: "littlewhale:memory", order: 3300 },
};

/** DeepSeek Harness's tool sections (`tool:bash` at 1000 to `tool:computer-use` at 3000): the guidance each tool plugin adds. */
export const DSH_TOOL_ORDERS = { min: 1000, max: 3000 };

/** DeepSeek Harness's orders from the structured-output notice (9900) up to the persona suffix (10200), which close a prompt. */
const TAIL_ORDERS = { min: 9900, max: 10199 };

/** The slots a section falls in, as the orders below name them. */
export const SLOTS = ["date", "identity", "prompt", "environment", "instructions", "tools", "skills", "memory", "tail", "suffix"];

/**
 * The slots in the order each `sectionOrder` choice puts them; `deepseek` keeps DeepSeek Harness's numbering.
 * - `kilo`: Kilo Code's soul, the agent's prompt, the environment, memory, instructions, tools, skills
 *   (packages/opencode/src/session/llm.ts and prompt.ts, as the G3 report's F1 lists them).
 * - `unsloth`: Unsloth Studio's order taken literally: the date line, `<agents_md>`, the chat's prompt, then what
 *   the server appends, memory, the tool nudge, and skills (studio/frontend/src/features/chat/utils/agents-md.ts,
 *   studio/backend/routes/inference.py).
 * - `littlewhale`: the agent's prompt after every harness text but skills and memory, so the agent's own words
 *   come last for a small model.
 */
export const SLOT_ORDERS = {
  kilo: ["date", "identity", "prompt", "environment", "memory", "instructions", "tools", "skills", "tail", "suffix"],
  unsloth: ["date", "identity", "instructions", "environment", "prompt", "memory", "tools", "skills", "tail", "suffix"],
  littlewhale: ["date", "identity", "environment", "instructions", "tools", "prompt", "skills", "memory", "tail", "suffix"],
};

/** The values of `sectionOrder`. */
export const SECTION_ORDERS = ["deepseek", "kilo", "unsloth", "littlewhale"];

/** Room for a slot's own orders: a slot's sections keep their relative order inside it. */
const SLOT_SPAN = 100_000;

/** The slot of each section LittleWhale names. */
const SLOT_OF_NAME = new Map([
  [SECTIONS.date.name, "date"],
  [SECTIONS.identity.name, "identity"],
  [HARNESS_IDENTITY, "identity"],
  [PERSONA_PREFIX, "prompt"],
  [SECTIONS.environment.name, "environment"],
  [SECTIONS.references.name, "environment"],
  [SECTIONS.instructions.name, "instructions"],
  [SECTIONS.toolGuidance.name, "tools"],
  [SECTIONS.skills.name, "skills"],
  [SECTIONS.memory.name, "memory"],
  [PERSONA_SUFFIX, "suffix"],
]);

/**
 * The slot of a section: by name for the sections LittleWhale knows, else by DeepSeek Harness's order (policies,
 * tool guidance, MCP servers, and deliverables are `tools`; the structured-output notice and local endpoints are
 * `tail`).
 * @param {{ name: string, order: number }} section
 * @returns {string}
 */
export function slotOf(section) {
  const named = SLOT_OF_NAME.get(section.name);
  if (named) return named;
  if (section.order <= -1000) return "identity";
  if (section.order >= TAIL_ORDERS.min && section.order <= TAIL_ORDERS.max) return "tail";
  if (section.order > TAIL_ORDERS.max) return "suffix";
  return "tools";
}

/**
 * The order a section takes under a `sectionOrder` choice: its slot's place times a span, plus its own order, so
 * sections of one slot keep their relative order. `deepseek` (and an unknown choice) keeps the section's order.
 * @param {{ name: string, order: number }} section
 * @param {string} choice
 * @returns {number}
 */
export function placedOrder(section, choice) {
  const slots = SLOT_ORDERS[choice];
  if (!slots) return section.order;
  return slots.indexOf(slotOf(section)) * SLOT_SPAN + section.order;
}

/**
 * Whether a section is the guidance a DeepSeek Harness tool plugin added for its tool.
 * @param {{ name: string, order: number }} section
 * @returns {boolean}
 */
export function isDshToolSection(section) {
  return section.name.startsWith("tool:") && section.order >= DSH_TOOL_ORDERS.min && section.order <= DSH_TOOL_ORDERS.max;
}

/**
 * Register a LittleWhale section in the calling context's scope, as literal text (no `{{…}}` interpolation).
 * @param {import("@deepseek-ai/cordis").Context} ctx  a context that injects `systemPrompt`; an agent preset's, for one agent
 * @param {keyof typeof SECTIONS} slot
 * @param {string | ((context: object) => string)} text  empty text contributes nothing
 * @returns {() => void}  the registration's disposer
 */
export function registerSection(ctx, slot, text) {
  const { name, order } = SECTIONS[slot];
  return ctx.systemPrompt.section({ name, order, text, interpolate: false });
}
