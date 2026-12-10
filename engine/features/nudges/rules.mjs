// The nudges feature's rules, as plain functions of texts and counters: whether a reply that announces an action
// without taking it gets the act nudge, whether a reply after a nudge is a stall to hide, and whether a tool result
// is an error that gets the tool-error nudge; and the texts the model reads. plugin.mjs applies them.
//
// Ported from Unsloth Studio (AGPL-3.0), commit 2453070ae4802f4e14ecffd10e593c613a1f70f8:
// studio/backend/core/inference/tool_call_parser.py (INTENT_SIGNAL and its parts, MAX_ACT_REPROMPTS,
// REPROMPT_MAX_CHARS, TOOL_ERROR_PREFIXES, TOOL_ERROR_NUDGE, reprompt_to_act_message, _normalize_for_repeat,
// is_reprompt_restatement) and studio/backend/core/inference/llama_cpp.py (_HAS_ANSWER_ARTIFACT,
// _FORCED_PLAN_INTENT, _FINAL_ANSWER_SIGNAL, _ANSWER_PIVOT, _should_suppress_forced_no_tool_output, and the nudge's
// conditions in the GGUF tool loop). Python's `\Z` is written `$(?![\s\S])`; Python's Unicode `\w` is JavaScript's
// ASCII `\w`.

/** Act nudges a turn may get before any tool ran in it (Unsloth's MAX_ACT_REPROMPTS, tool_call_parser.py). */
export const MAX_NUDGES_BEFORE_TOOLS = 3;

/** Act nudges a turn may get after a tool ran in it: Unsloth allows one, since a retry runs tools again (llama_cpp.py). */
export const MAX_NUDGES_AFTER_TOOLS = 1;

/** A reply this long or longer is an answer, never a stall (Unsloth's REPROMPT_MAX_CHARS, tool_call_parser.py). */
export const MAX_STALL_CHARS = 2000;

/**
 * Appended to a tool result that begins with an error prefix, so the model tries something else. Unsloth's
 * TOOL_ERROR_NUDGE (tool_call_parser.py), with its leading blank line.
 */
export const TOOL_ERROR_NUDGE = "\n\nThe tool call encountered an issue. Please try a different approach or rephrase your request.";

/** The starts of a tool result that is an error: Unsloth's TOOL_ERROR_PREFIXES (tool_call_parser.py). DeepSeek Harness's `Error: ` envelope is the first. */
export const TOOL_ERROR_PREFIXES = ["Error:", "Error ", "Search failed", "Execution error", "Blocked:", "Exit code", "Failed to fetch", "Failed to resolve", "No query provided"];

/**
 * The user message sent after a reply that announced an action without taking it, naming the agent's tools.
 * Unsloth's reprompt_to_act_message (tool_call_parser.py); the tools are joined with " or ", and "an available
 * tool" stands in when none is named.
 * @param {string[]} tools
 * @returns {string}
 */
export function actNudgeText(tools) {
  const hint = tools.length ? tools.join(" or ") : "an available tool";
  return `You have access to enabled tools. If a tool is needed to satisfy the user's request or complete the action you described, call ${hint} now. If no tool is needed, provide the final answer and follow the user's requested format.`;
}

// Narrow on purpose: "install"/"add"/"open" are advice to the user, not work this turn.
const ACTION_VERB = String.raw`(?:search|check|look|find|fetch|get|call|use|run|query|invoke|analy[sz]e|review|inspect|read|gather|examine|retrieve|browse|consult|verify|confirm|compute|calculate|determine|identify|render)`;
// Sign-offs that name no work only close a question to the user.
const SIGN_OFF = String.raw`(?:dig\s+in|help\s+analy[sz]e)\b(?=[^\w]*$(?![\s\S]))`;
const HELP_OFFER = String.raw`(?:do(?:ing)?\s+my\s+best|try\s+my\s+best|be\s+(?:able|happy|glad)\s+to\b|assist\b|help\s+you\b(?!\s+${ACTION_VERB})|give\s+you\s+accurate\b|${SIGN_OFF})`;

/** A reply that says what the model will do next: Unsloth's INTENT_SIGNAL (tool_call_parser.py). */
export const INTENT_SIGNAL = new RegExp(
  "(" +
    // Direct intent ("I'll"); negated forms ("I will not") and help offers are not.
    String.raw`\b(i['’](ll|m going to|m gonna)|i am (going to|gonna)|i will|i shall)\b(?!\s+(?:not|never)\b)(?!\s+${HELP_OFFER})` +
    "|" +
    // "let me know" hands control back rather than announcing an action.
    String.raw`\b(?:let me|allow me)\b(?!\s+(?:not|never|know)\b)(?!\s+${SIGN_OFF})(?!\s+to\s+${HELP_OFFER})` +
    "|" +
    // "first" must open a sentence and be followed by a plan.
    String.raw`(?:^|[.!?]\s+)\s*(?:the\s+)?first\s+step\b` +
    String.raw`|(?:^|[.!?]\s+)\s*first\s*[,:–—-]?\s+(?:my|our)\s+(?:plan|approach|step)\b` +
    String.raw`|(?:^|[.!?]\s+)\s*first\s*[,:–—-]?\s+(?:i|we|let['’]?s|let us)\b` +
    String.raw`|(?:^|[.!?]\s+)\s*first\s*[,:–—-]?\s+${ACTION_VERB}\b` +
    "|" +
    // "Step N" counts only before an action or as a "Step N:" heading.
    String.raw`\bstep \d+[ \t*_]*(?::[ \t*_\r]*$|(?:[:,.)–—-][ \t*_]*)?(?:\r?\n(?:[ \t]*\r?\n)?[ \t*_#>-]*(?:\d+[.)][ \t*_]*)?)?(?:(?:let['’]?s|let us)\b|${ACTION_VERB}\b))` +
    "|" +
    String.raw`\bhere['’]?s (?:my |the |a )?(?:plan|approach)` +
    "|" +
    String.raw`\b(?:now i|next i)\b` +
    ")",
  "im",
);

/** A finished piece of work in a reply: a closed code fence or a complete page. Unsloth's _HAS_ANSWER_ARTIFACT (llama_cpp.py). */
export const ANSWER_ARTIFACT = new RegExp(
  String.raw`(?<!\`)(?<bf>\`{3,})(?!\`)[^\r\n]{0,600}\r?\n[\s\S]{1,4000}?\r?\n[ \t>]*\k<bf>\`*[ \t]*(?:\r?\n|$)` +
    String.raw`|(?<!~)(?<tf>~{3,})(?!~)[^\r\n]{0,600}\r?\n[\s\S]{1,4000}?\r?\n[ \t>]*\k<tf>~*[ \t]*(?:\r?\n|$)` +
    String.raw`|(?:<!doctype\b[\s\S]{0,200}?)?<html\b[^>]{0,600}>[^<]{0,400}<[a-zA-Z!/][\s\S]{0,4000}?<\/html\s*>` +
    String.raw`|<svg\b[^>]{0,600}>[^<]{0,400}<[a-zA-Z!/][\s\S]{0,4000}?<\/svg\s*>`,
  "i",
);

/** A sentence that says the model must use a tool, which after a nudge is a stall: Unsloth's _FORCED_PLAN_INTENT (llama_cpp.py). */
export const FORCED_PLAN_INTENT = /(?:^|[.!?]\s+)\s*(?:i\s+(?:(?:need|have|ought)\s+to|should|must)|need\s+to|going\s+to|must|should)\s+(?:\w+\s+){0,2}?(?:call|use|run|search|fetch|render)\b/im;

/** Words that mark an answer, which is never hidden: Unsloth's _FINAL_ANSWER_SIGNAL (llama_cpp.py). */
export const FINAL_ANSWER_SIGNAL = /\b(?:final\s+answer|answer\s*:|here\s+is|here's|in\s+summary|result\s*:|(?:the\s+)?answer\s+is(?!\s+(?:not|unavailable|unknown|unclear|missing)\b))\b/i;

/** A plan that turns to an answer: Unsloth's _ANSWER_PIVOT (llama_cpp.py). */
export const ANSWER_PIVOT = /\b(?:but|however|although|though|that\s+said|in\s+the\s+meantime|meanwhile)\b[\W_]*(?:\w+[\W_]+){1,}\w/i;

const TRAIL_PUNCT = ".,;:!?\"'`()[]{}<>‘’“”";
const LEAD_PUNCT = "\"'`([{‘“";

/** A text as a repeat is compared: lower case, words stripped of surrounding punctuation (Unsloth's _normalize_for_repeat). */
export function normalizeForRepeat(text) {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      let end = word.length;
      while (end > 0 && TRAIL_PUNCT.includes(word[end - 1])) end -= 1;
      let start = 0;
      while (start < end && LEAD_PUNCT.includes(word[start])) start += 1;
      return word.slice(start, end) || word;
    })
    .join(" ");
}

/**
 * Whether a reply says the same as an earlier one, word for word once normalized (Unsloth's is_reprompt_restatement).
 * @param {string} text
 * @param {string} previous
 * @returns {boolean}
 */
export function isRestatement(text, previous) {
  if (!previous) return false;
  const a = normalizeForRepeat(text);
  return Boolean(a) && a === normalizeForRepeat(previous);
}

/**
 * Whether a reply is short and announces an action (Unsloth's is_short_intent_without_action).
 * @param {string} text
 * @returns {boolean}
 */
export function isShortIntent(text) {
  const stripped = text.trim();
  return stripped.length > 0 && stripped.length < MAX_STALL_CHARS && INTENT_SIGNAL.test(stripped);
}

/**
 * Whether a reply holds a finished piece of work: a closed code fence or a complete HTML or SVG page.
 * @param {string} text
 * @returns {boolean}
 */
export function hasAnswerArtifact(text) {
  return ANSWER_ARTIFACT.test(text);
}

/**
 * Whether a reply with no tool call gets the act nudge.
 * @param {object} input
 * @param {string} input.text  the reply's text
 * @param {string[]} input.tools  the agent's tools; none means no nudge
 * @param {boolean} input.acted  a tool ran earlier in the turn
 * @param {number} input.nudges  act nudges this turn so far
 * @param {number} input.nudgesAfterTools  act nudges this turn after a tool ran
 * @param {string} input.lastNudged  the reply the last nudge answered, cleared when a tool runs
 * @returns {boolean}
 */
export function shouldNudge({ text, tools, acted, nudges, nudgesAfterTools, lastNudged }) {
  if (!tools.length) return false;
  const [used, cap] = acted ? [nudgesAfterTools, MAX_NUDGES_AFTER_TOOLS] : [nudges, MAX_NUDGES_BEFORE_TOOLS];
  if (used >= cap) return false;
  const stripped = text.trim();
  if (isRestatement(stripped, lastNudged)) return false;
  if (stripped.length >= MAX_STALL_CHARS) return false;
  return isShortIntent(stripped) && !hasAnswerArtifact(stripped);
}

/**
 * Whether a reply that follows a nudge, and gets none itself, is a stall that is not shown as the answer. A reply
 * with answer words is always kept, and so is anything a plan turns to (Unsloth's
 * _should_suppress_forced_no_tool_output).
 * @param {string} text  the reply
 * @param {string} previous  the reply the nudge answered
 * @returns {boolean}
 */
export function shouldSuppress(text, previous) {
  const stripped = text.trim();
  if (!stripped || stripped.length >= MAX_STALL_CHARS) return false;
  if (FINAL_ANSWER_SIGNAL.test(stripped)) return false;
  const plan = FORCED_PLAN_INTENT.exec(stripped);
  if (plan) return !ANSWER_PIVOT.test(stripped.slice(plan.index + plan[0].length));
  if (!isShortIntent(stripped)) return false;
  return !previous || isRestatement(stripped, previous);
}

/**
 * Whether a tool result's text is an error that gets the tool-error nudge.
 * @param {string} text
 * @returns {boolean}
 */
export function isToolError(text) {
  const start = text.trimStart();
  return TOOL_ERROR_PREFIXES.some((prefix) => start.startsWith(prefix));
}
