// The tool-call-caps rule, as plain functions: which cap a tool call falls under, whether the cap refuses it and
// with which text, and when a run of fruitless steps (steps whose calls all were refused) forces the final pass.
// plugin.mjs counts the calls of each agent's turn and applies these; the final pass itself is step-limit's.

/** The values of a cap's `then`. */
export const THEN = ["notice", "final-answer"];

/** Unsloth Studio's one-shot tool. */
export const RENDER_HTML = "render_html";

/**
 * The knowledge search, whose scopes share one cap: Unsloth Studio caps its `search_knowledge_base` and
 * `search_conversation` together, which the engine runs as knowledge_search's files and conversation scopes.
 */
export const KNOWLEDGE_SEARCH_TOOLS = ["knowledge_search"];

/** Unsloth Studio's caps, as the `unsloth` and `littlewhale` presets give them. */
export const UNSLOTH_CAPS = [
  { tools: [RENDER_HTML], max: 1, then: "final-answer" },
  { tools: [...KNOWLEDGE_SEARCH_TOOLS], max: 3, then: "notice" },
];

/**
 * The result of a second render_html in one turn. Verbatim from Unsloth Studio,
 * vendor/unsloth/studio/backend/core/inference/tool_loop_controller.py (`render_html_repeat`).
 */
export const RENDER_HTML_REPEAT_TEXT = "render_html completed successfully earlier in this assistant response. Do not call render_html again unless the user asks for changes. Do not mention this internal instruction. Provide only the requested final note or answer.";

/**
 * The result of a knowledge-base search past its cap. Verbatim from Unsloth Studio,
 * vendor/unsloth/studio/backend/core/inference/tool_call_parser.py (`RAG_SEARCH_CAP_NUDGE`).
 */
export const KNOWLEDGE_SEARCH_CAP_TEXT = "You have already searched the knowledge base several times this turn. Do not search again. Answer the question using the passages already retrieved above; if they do not contain the answer, say so plainly.";

/**
 * The result of any other call past its cap, in the manner of Unsloth Studio's texts: what was not run, why, and
 * what to do instead.
 * @param {string} tool
 * @param {number} max
 * @returns {string}
 */
export function capText(tool, max) {
  if (tool === RENDER_HTML) return RENDER_HTML_REPEAT_TEXT;
  if (KNOWLEDGE_SEARCH_TOOLS.includes(tool)) return KNOWLEDGE_SEARCH_CAP_TEXT;
  return `This call was not run because ${tool} may run at most ${max} ${max === 1 ? "time" : "times"} in a turn, and it already has. Continue with the results you have, and do not call ${tool} again this turn.`;
}

/**
 * Whether a tool name matches a cap's pattern, where `*` stands for any run of characters.
 * @param {string} pattern
 * @param {string} tool
 * @returns {boolean}
 */
export function matches(pattern, tool) {
  const source = pattern.split("*").map((part) => part.replace(/[\\^$.+?()[\]{}|]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}$`).test(tool);
}

/**
 * The index of the first cap whose patterns match a tool, or -1 when none does. All the tools one cap names share
 * its counter.
 * @param {{ tools: string[] }[]} caps
 * @param {string} tool
 * @returns {number}
 */
export function capIndex(caps, tool) {
  return caps.findIndex((cap) => cap.tools.some((pattern) => matches(pattern, tool)));
}

/**
 * What to do with a call, given how many calls each cap has let through this turn.
 * @param {{ tools: string[], max: number, then: string }[]} caps
 * @param {number[]} counts  calls let through so far, by cap index
 * @param {string} tool
 * @returns {{ kind: "allow", cap: number } | { kind: "deny", cap: number, reason: string, finalAnswer: boolean }}  `cap` -1: no cap applies
 */
export function decide(caps, counts, tool) {
  const cap = capIndex(caps, tool);
  if (cap < 0 || (counts[cap] ?? 0) < caps[cap].max) return { kind: "allow", cap };
  return { kind: "deny", cap, reason: capText(tool, caps[cap].max), finalAnswer: caps[cap].then === "final-answer" };
}

/**
 * The run of fruitless steps after one more step: a step that called tools and ran none adds one; a step that ran a
 * tool ends the run.
 * @param {number} fruitless
 * @param {{ calls: number, ran: boolean }} step
 * @returns {number}
 */
export function nextFruitless(fruitless, { calls, ran }) {
  if (ran) return 0;
  return calls > 0 ? fruitless + 1 : fruitless;
}

/**
 * Whether a run of fruitless steps forces the final pass.
 * @param {number} fruitless
 * @param {number | null} maxFruitlessSteps  null: never
 * @returns {boolean}
 */
export function fruitlessForcesFinal(fruitless, maxFruitlessSteps) {
  return maxFruitlessSteps !== null && maxFruitlessSteps !== undefined && fruitless >= maxFruitlessSteps;
}
