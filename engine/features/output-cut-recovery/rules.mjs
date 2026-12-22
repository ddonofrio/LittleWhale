// The output-cut-recovery rules, as plain functions: whether a reply cut by its token limit is continued and how,
// the echo-loop check that refuses continuing an answer, the request a continuation sends, and what the engine
// reports when it stops recovering. plugin.mjs applies them; stream.mjs joins the attempts.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/repetition_guard.py
// (`is_repetition_dominated`), tool_call_parser.py (`unfinished_thought_progress`, `continue_after_length_message`,
// `thinking_exhausted_message`, `reasoning_cap_spent_message`), and the length continuations of llama_cpp.py.
// Kilo Code's warnings are from packages/opencode/src/kilocode/session/processor.ts (MIT, commit 7c44bcc).

/** The values of `answerContinuation`. */
export const ANSWER_CONTINUATIONS = ["prefill", "message", "off"];

/** Characters of a cut thought carried into its retry: replaying the whole thought reproduces the same ending (Unsloth Studio's `_LENGTH_PROGRESS_TAIL_CHARS`). */
export const THOUGHT_TAIL_CHARS = 600;

/** Shorter fragments are too short to judge an echo loop in (Unsloth Studio's `MIN_FRAGMENT_LENGTH`). */
export const MIN_FRAGMENT_LENGTH = 400;

/** An exact repeat this long exceeds normal phrasing and boilerplate (Unsloth Studio's `_REPEAT_WINDOW`). */
export const REPEAT_WINDOW = 60;

/** A run repeating at least this many times is a signal even in a short fragment (Unsloth Studio's `_MIN_REPEAT_COUNT`). */
export const MIN_REPEAT_COUNT = 5;

/** The share of the fragment repeated runs must cover to dominate it (Unsloth Studio's `_DOMINANCE_RATIO`). */
export const DOMINANCE_RATIO = 0.5;

/** A memory bound only; real fragments stay far below it (Unsloth Studio's `_MAX_TRACKED_WINDOWS`). */
export const MAX_TRACKED_WINDOWS = 100_000;

/**
 * Tokens a reply may fall short of the window by and still count as filling it: the provider's count and the
 * engine's differ by a little (the compaction-triggers feature's cut-thought rule uses the same slack).
 */
export const WINDOW_SLACK_TOKENS = 16;

/**
 * Sent as a user message after a cut thought's progress: act now, since more thinking would repeat the ending.
 * From Unsloth Studio's `continue_after_length_message`.
 */
export const ACT_NOW_TEXT = "You ran out of room while thinking, so nothing was produced. Stop thinking and act: call a tool or answer now. If it will not all fit, deliver the first part and continue after.";

/**
 * Sent as a user message after a cut answer, when the answer is continued by a message (`answerContinuation`
 * `message`). LittleWhale's own: no source project continues without prefill.
 */
export const CONTINUE_TEXT = "Continue exactly where you stopped.";

/** Kilo Code's `OUTPUT_LENGTH_WARNING`, a notice when a cut reply that wrote an answer or a call is left as it is. */
export const OUTPUT_LENGTH_WARNING = "The model hit its output limit, so this response may be incomplete.";

/** Kilo Code's `REASONING_LENGTH_WARNING`, the notice when a cut reply wrote only a thought and is left as it is. */
export const REASONING_LENGTH_WARNING = "The model hit its output limit while reasoning and produced no actionable output. Try disabling reasoning or increasing the output limit.";

/**
 * The assistant message that stands in for a cut thought in its retry. From Unsloth Studio's
 * `unfinished_thought_progress`.
 * @param {string} reasoning  the thought so far
 * @returns {string}
 */
export function thoughtProgressText(reasoning) {
  const tail = reasoning.trim().slice(-THOUGHT_TAIL_CHARS).trimStart();
  return `Where I had got to:\n${tail}`;
}

/**
 * The answer, and a notice, when a thought is cut again after its retries and the window was full. From Unsloth
 * Studio's `thinking_exhausted_message`.
 * @param {number | null} [window]  the model's context window in tokens
 * @returns {string}
 */
export function thinkingExhaustedText(window = null) {
  const size = window ? `${window}-token ` : "";
  return (
    `The model spent the whole of its ${size}window on reasoning and had none left for an answer, twice in a row.\n\n` +
    "To get past this:\n" +
    "- Lower the reasoning effort, or turn thinking off\n" +
    "- Or raise the context length, so a thought and an answer both fit\n" +
    "- Or ask for a smaller piece of the task at a time"
  );
}

/**
 * The answer, and a notice, when a thought is cut again after its retries because the reply's cap was spent, not
 * the window: raising the window is the wrong lever. From Unsloth Studio's `reasoning_cap_spent_message`.
 * @param {number | null} [maxTokens]  the reply's cap in tokens
 * @returns {string}
 */
export function capSpentText(maxTokens = null) {
  const allowance = maxTokens ? ` of ${maxTokens} tokens` : "";
  return (
    `The model used its whole output allowance${allowance} on reasoning and had none left for an answer.\n\n` +
    "To get past this:\n" +
    "- Raise Max Tokens, so a thought and an answer both fit\n" +
    "- Or lower the reasoning effort, or turn thinking off\n" +
    "- Or ask for a smaller piece of the task at a time"
  );
}

/** Lines of a text as Python's `splitlines` gives them, for the line pass. */
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;

/**
 * Whether a cut answer is mostly long verbatim repeats, an echo loop that must not be continued. Fails open: text
 * it cannot judge is not repetitive. A port of Unsloth Studio's `is_repetition_dominated`: a line pass first, then
 * non-overlapping exact windows of 60 characters.
 * @param {unknown} text
 * @returns {boolean}
 */
export function isRepetitionDominated(text) {
  if (typeof text !== "string") return false;
  const length = text.length;
  if (length < MIN_FRAGMENT_LENGTH) return false;
  if (lineRepetitionDominated(text, length)) return true;
  const needed = Math.max(MIN_REPEAT_COUNT, Math.ceil((length * DOMINANCE_RATIO) / REPEAT_WINDOW));
  const counts = new Map();
  const coveredTo = new Map();
  for (let index = 0; index <= length - REPEAT_WINDOW; index += 1) {
    const key = text.slice(index, index + REPEAT_WINDOW);
    if (index < (coveredTo.get(key) ?? 0)) continue;
    if (!counts.has(key) && counts.size >= MAX_TRACKED_WINDOWS) continue;
    const seen = (counts.get(key) ?? 0) + 1;
    if (seen >= needed) return true;
    counts.set(key, seen);
    coveredTo.set(key, index + REPEAT_WINDOW);
  }
  return false;
}

/** The line pass of the echo check: one stripped line repeated at least 5 times covering half the text. */
function lineRepetitionDominated(text, length) {
  const counts = new Map();
  for (const line of text.split(LINE_BREAK)) {
    const normalized = line.trim();
    if (normalized) counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  for (const [line, seen] of counts) {
    if (seen >= MIN_REPEAT_COUNT && seen * line.length >= length * DOMINANCE_RATIO) return true;
  }
  return false;
}

/**
 * What to do with an attempt of a step that ended on its token limit.
 * @param {object} input
 * @param {{ text: string, reasoning: string, calls: number }} input.output  everything the step wrote so far, every attempt joined
 * @param {number} input.continued  continuations the step has used
 * @param {number | null} input.limit  `lengthContinuations`; null for no limit
 * @param {string} input.answerContinuation  `prefill`, `message`, or `off`
 * @returns {{ kind: "thought" } | { kind: "answer", mode: "prefill" | "message" } | { kind: "stop", why: "calls" | "off" | "exhausted" | "echo" | "empty" }}
 */
export function decideCut({ output, continued, limit, answerContinuation }) {
  if (output.calls > 0) return { kind: "stop", why: "calls" };
  const answered = output.text.trim() !== "";
  if (!answered && !output.reasoning.trim()) return { kind: "stop", why: "empty" };
  if (limit === 0) return { kind: "stop", why: "off" };
  if (limit !== null && continued >= limit) return { kind: "stop", why: "exhausted" };
  if (!answered) return { kind: "thought" };
  if (answerContinuation === "off") return { kind: "stop", why: "off" };
  if (isRepetitionDominated(output.text.trim())) return { kind: "stop", why: "echo" };
  return { kind: "answer", mode: answerContinuation };
}

/**
 * The messages a continuation adds after the request's own, in order, as `{ role, text }`: after a cut thought, its
 * progress and the act-now message; after a cut answer asked to continue, the partial answer and the continue
 * message. A prefilled answer adds no message here: the gateway's `prefill` field puts the partial last.
 * @param {{ kind: "thought" } | { kind: "answer", mode: string }} plan
 * @param {{ text: string, reasoning: string }} output  what the step wrote so far
 * @returns {{ role: "assistant" | "user", text: string }[]}
 */
export function continuationMessages(plan, output) {
  if (plan.kind === "thought") return [{ role: "assistant", text: thoughtProgressText(output.reasoning) }, { role: "user", text: ACT_NOW_TEXT }];
  if (plan.mode === "message") return [{ role: "assistant", text: output.text }, { role: "user", text: CONTINUE_TEXT }];
  return [];
}

/**
 * Whether a thought was cut by the window rather than the reply's cap: the prompt and the reply filled the window.
 * Unknown usage or window counts as the window when no cap is known, and as the cap otherwise.
 * @param {{ usage: { inputTokens?: number, outputTokens?: number, cacheReadTokens?: number } | null, window: number | null, cap: number | null }} input
 * @returns {boolean}
 */
export function cutByWindow({ usage, window, cap }) {
  const output = usage?.outputTokens ?? null;
  if (cap !== null && output !== null && output >= cap) return false;
  if (window !== null && usage) {
    const used = (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (output ?? 0);
    return used >= window - WINDOW_SLACK_TOKENS;
  }
  return cap === null;
}

/**
 * What the engine reports when a step that ended on its token limit is left as it is: a notice for the client, and
 * for a thought exhausted after its retries, the answer the turn gives instead of the thought.
 * @param {object} input
 * @param {{ text: string, reasoning: string, calls: number }} input.output
 * @param {string} input.why  `decideCut`'s reason, or `no-room` when a continuation would not fit
 * @param {boolean} input.byWindow  whether the window, not the cap, cut the last attempt
 * @param {number | null} input.window
 * @param {number | null} input.cap
 * @returns {{ notice: string, answer: string | null } | null}  null when nothing is reported
 */
export function reportOf({ output, why, byWindow, window, cap }) {
  if (why === "empty") return null;
  const thoughtOnly = output.calls === 0 && !output.text.trim();
  if (thoughtOnly && (why === "exhausted" || why === "no-room")) {
    const text = byWindow ? thinkingExhaustedText(window) : capSpentText(cap);
    return { notice: text, answer: text };
  }
  return { notice: thoughtOnly ? REASONING_LENGTH_WARNING : OUTPUT_LENGTH_WARNING, answer: null };
}
