// The compaction-limits-and-refusals feature's rules: the texts of a context that cannot fit and of a tool call
// refused for want of room, which part of the prompt to blame, Unsloth Studio's rescue, and the room a tool call
// needs. Pure functions.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/context_refusal.py
// (`_TURN_DOMINATES`, `_ROLE_ADVICE`, `oversize_advice`, `describe_oversize`, `_TOOL_LEVERS`,
// `describe_unservable_tool_call`) and context_window.py (the rescue); the exhausted text from Kilo Code (MIT, commit
// 7c44bcc), packages/opencode/src/kilocode/session/prompt.ts.

/** The choices of `whenContextCannotFit`. */
export const CANNOT_FIT = ["sendAnyway", "stopWithError", "refuseWithAdvice"];

/** The share of the irreducible prompt the newest part must reach to be blamed (Unsloth Studio). */
export const TURN_DOMINATES = 0.66;

/** A tool call needs at least the window over this, plus REPLY_FLOOR_EXTRA, left to reply (g2-context F11). */
export const REPLY_FLOOR_DIVISOR = 16;
export const REPLY_FLOOR_EXTRA = 128;

/** The code of the turn error when the context cannot fit. */
export const CANNOT_FIT_CODE = "CONTEXT_CANNOT_FIT";

/** Unsloth Studio's advice by the role that dominates the prompt: the cause when it fits alone, when it does not, and the lever. */
export const ROLE_ADVICE = {
  user: ["Most of this prompt is the message just sent", "The message just sent does not fit on its own", "send it in smaller pieces"],
  tool: ["Most of this prompt is a single tool result", "A tool returned more than this context window can hold", "ask for a smaller slice of the file or page"],
  assistant_tool_call: ["Most of this prompt is the file the model passed to a tool", "The file the model passed to a tool does not fit on its own", "ask for a smaller file, or raise the Context Length before retrying"],
  assistant_tool_payload: ["Most of this prompt is what the model passed to a tool", "What the model passed to a tool does not fit on its own", "ask for less in one call, or raise the Context Length before retrying"],
  assistant: ["Most of this prompt is the reply being continued", "The reply being continued is already too long for this window", "start a new reply"],
  system: ["Most of this prompt is the system instructions", "The system instructions do not fit on their own", "shorten the system prompt"],
};

/** Unsloth Studio's floor text: what survives every drop is already over the window. */
export const FLOOR_ADVICE =
  "Even with every earlier turn dropped, this prompt would still be too long, so shortening the conversation will not help. Increase the Context Length in Model settings, or reduce what every request carries: the system prompt and any tools that are enabled.";
/** Unsloth Studio's generic advice. */
export const GENERIC_ADVICE = "Try increasing the Context Length in Model settings, or shorten the conversation.";

/** Unsloth Studio's levers by tool, with LittleWhale's tools that do the same named after them. */
export const TOOL_LEVERS = {
  edit_file: "ask for a smaller file",
  python: "run a shorter program",
  terminal: "run a shorter command",
  render_html: "render a smaller page",
  web_search: "ask a narrower question",
  // Unsloth Studio's search_knowledge_base and search_conversation, both knowledge_search here.
  knowledge_search: "ask a narrower question",
};
const TOOL_ALIASES = { write: "edit_file", edit: "edit_file", apply_patch: "edit_file", run_code: "python", bash: "terminal" };

/**
 * Kilo Code's text when the attempts ran out.
 * @param {number} attempts
 * @returns {string}
 */
export function exhaustedText(attempts) {
  return `Compaction exhausted: context still exceeds model limits after ${attempts} attempt${attempts === 1 ? "" : "s"}. Start a new session to continue.`;
}

/**
 * Unsloth Studio's advice for a prompt that cannot fit (`oversize_advice`).
 * @param {{ role: string | null, part: number, irreducible: number, shared: number, window: number }} input
 *   `role`: the role of the newest part; `part`: its tokens; `irreducible`: what no drop removes; `shared`: the
 *   system prompt and tools, counted in both
 * @returns {string}
 */
export function oversizeAdvice({ role, part, irreducible, shared, window }) {
  const floor = Math.max(0, Math.min(shared, part - 1, irreducible - 1));
  const own = part - floor;
  const rest = irreducible - floor;
  const advice = role && own > 0 && rest > 0 && own >= TURN_DOMINATES * rest ? ROLE_ADVICE[role] : null;
  if (!advice) return irreducible > 0 && window > 0 && irreducible >= window ? FLOOR_ADVICE : GENERIC_ADVICE;
  const fitsAlone = !(window && own >= window);
  const [dominant, oversize, lever] = advice;
  return `${fitsAlone ? dominant : oversize}, so shortening the conversation ${fitsAlone ? "will not help much" : "will not help"}. Increase the Context Length in Model settings, or ${lever}.`;
}

/**
 * Unsloth Studio's whole refusal (`describe_oversize`).
 * @param {number} requestTokens
 * @param {number} window
 * @param {string} advice
 * @returns {string}
 */
export function describeOversize(requestTokens, window, advice) {
  return `Message too long: ${requestTokens} tokens exceeds the ${window}-token context window. ${advice}`;
}

/**
 * Unsloth Studio's refusal of a tool call that would leave no room to reply (`describe_unservable_tool_call`).
 * @param {string} tool
 * @param {number} requestTokens
 * @param {number} window
 * @returns {string}
 */
export function unservableToolText(tool, requestTokens, window) {
  const lever = TOOL_LEVERS[TOOL_ALIASES[tool] ?? tool] ?? "ask for less in one call";
  return `Not enough context left to run ${tool}: the next request would be about ${requestTokens} tokens of a ${window}-token window, leaving no room to reply. Nothing was written. Increase the Context Length in Model settings, or ${lever}, then try again.`;
}

/**
 * Whether a tool call leaves the reply too little room: less than the window over 16, plus 128.
 * @param {number} measured
 * @param {number} window
 * @returns {boolean}
 */
export function noRoomForReply(measured, window) {
  return window - measured < Math.floor(window / REPLY_FLOOR_DIVISOR) + REPLY_FLOOR_EXTRA;
}

/**
 * Unsloth Studio's rescue: a prompt that was over the whole window and, trimmed, leaves the reply its floor is sent.
 * @param {{ initial: number, after: number, window: number, budget: number }} input
 * @returns {boolean}
 */
export function rescued({ initial, after, window, budget }) {
  if (initial < window || after >= initial) return false;
  const floor = Math.min(Math.max(1, Math.floor(window / REPLY_FLOOR_DIVISOR)), window - budget);
  return after + floor <= window;
}

/**
 * The role whose content dominates a prompt's newest part, as Unsloth Studio names it.
 * @param {object | null} message  the newest message
 * @returns {string | null}
 */
export function roleOfPart(message) {
  if (!message) return null;
  if (message.role === "assistant") return (message.content ?? []).some((block) => block?.type === "tool-call") ? "assistant_tool_payload" : "assistant";
  return message.role ?? null;
}
