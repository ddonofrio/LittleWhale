// How much of a research run's material each model call carries, as plain functions: a call's prompt has a budget
// of characters from the model's window (three characters a token, less a reserve for the answer), and the
// question, the plan, the source catalog, the conversation, the model-derived JSON, and the evidence share it by
// priority; evidence is shared evenly across steps ("water-filled") and cut with a marker; JSON blocks that do not
// fit become `{}` so they stay valid. With no known window the hard caps apply alone.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/research_runs.py (`_prompt_char_budget`,
// `_trimmable_budget`, `_water_fill`, `_truncate_evidence`, `_bounded_synthesis_evidence`, `_fit_synthesis_context`,
// `_fit_decision_inputs`, `_fit_source_catalog`, `_fit_synthesis_catalogs`, and their constants).

/** The most characters of conversation a call carries (`_MAX_CONTEXT_CHARS`). */
export const MAX_CONTEXT_CHARS = 12_000;

/** The most characters of one earlier message in that conversation (`_MAX_CONTEXT_MESSAGE_CHARS`). */
export const MAX_CONTEXT_MESSAGE_CHARS = 4_000;

/** The most characters of evidence a call carries (`_MAX_SYNTHESIS_EVIDENCE_CHARS`). */
export const MAX_EVIDENCE_CHARS = 32_000;

/** The evidence kept even when the rest is large (`_MIN_SYNTHESIS_EVIDENCE_CHARS`). */
export const MIN_EVIDENCE_CHARS = 1_500;

/** The question kept even when the rest is large (`_MIN_QUESTION_CHARS`). */
export const MIN_QUESTION_CHARS = 800;

/** Characters per token when a window is turned into characters (`_SYNTHESIS_EVIDENCE_CHARS_PER_TOKEN`). */
export const CHARS_PER_TOKEN = 3;

/** Tokens kept for the answer (`_SYNTHESIS_CONTEXT_RESERVE_TOKENS`). */
export const RESERVE_TOKENS = 4_096;

/** The most characters of one step's result kept as evidence (`_research`: `result[:12000]`). */
export const MAX_STEP_RESULT_CHARS = 12_000;

/** The marker after evidence that was cut (`_truncate_evidence`). */
export const EVIDENCE_TRUNCATED = "\n[Evidence truncated]";

/**
 * A call's prompt budget in characters, or null when the window is unknown; the answer's reserve is at most half the
 * window (`_prompt_char_budget`).
 * @param {number | null} contextWindow  tokens
 * @param {number} [reserveTokens]
 * @returns {number | null}
 */
export function promptCharBudget(contextWindow, reserveTokens = RESERVE_TOKENS) {
  if (!contextWindow) return null;
  const reserve = Math.min(reserveTokens, Math.max(1, Math.floor(contextWindow / 2)));
  return Math.floor(Math.max(0, contextWindow - reserve) * CHARS_PER_TOKEN);
}

/**
 * Characters left for a trimmable section: the hard cap with no budget, else what the fixed part leaves, never
 * below 0 (`_trimmable_budget`).
 * @param {number | null} total
 * @param {number} fixed
 * @param {number} cap
 * @returns {number}
 */
export function trimmableBudget(total, fixed, cap) {
  if (total === null || total === undefined) return cap;
  return Math.max(0, Math.min(cap, total - fixed));
}

/**
 * Limits that share `available` among items as evenly as their lengths allow, the shortest served first
 * (`_water_fill`).
 * @param {number[]} lengths
 * @param {number} available
 * @returns {number[]}
 */
export function waterFill(lengths, available) {
  const limits = lengths.map(() => 0);
  let left = available;
  const order = lengths.map((_, index) => index).sort((a, b) => lengths[a] - lengths[b]);
  order.forEach((index, position) => {
    limits[index] = Math.min(lengths[index], Math.floor(left / (lengths.length - position)));
    left -= limits[index];
  });
  return limits;
}

/**
 * A text cut to `limit` characters with the truncation marker (`_truncate_evidence`).
 * @param {string} text
 * @param {number} limit
 * @returns {string}
 */
export function truncateEvidence(text, limit) {
  if (text.length <= limit) return text;
  if (limit <= EVIDENCE_TRUNCATED.length) return text.slice(0, limit);
  return text.slice(0, limit - EVIDENCE_TRUNCATED.length).trimEnd() + EVIDENCE_TRUNCATED;
}

/**
 * The steps' notes as one evidence text of at most `maxChars`, shared evenly (`_bounded_synthesis_evidence`).
 * @param {string[]} notes
 * @param {number} [maxChars]
 * @returns {string}
 */
export function boundedEvidence(notes, maxChars = MAX_EVIDENCE_CHARS) {
  if (!notes.length) return "(none)";
  if (maxChars <= 0) return "";
  const separator = "\n\n";
  const available = Math.max(0, maxChars - separator.length * (notes.length - 1));
  const limits = waterFill(notes.map((note) => note.length), available);
  return notes.map((note, index) => truncateEvidence(note, limits[index])).join(separator).slice(0, maxChars);
}

/**
 * The evidence and the model-derived JSON blocks of a synthesis call within its budget: blocks by priority, each
 * `{}` when it does not fit, the evidence the rest (`_fit_synthesis_context`).
 * @param {string[]} notes
 * @param {object[]} payloads  in priority order
 * @param {number} fixed  the characters of the call's fixed part
 * @param {number | null} total  the call's budget
 * @returns {{ evidence: string, payloads: string[] }}
 */
export function fitSynthesisContext(notes, payloads, fixed, total) {
  const budget = trimmableBudget(total, fixed, MAX_EVIDENCE_CHARS);
  const placeholder = "{}";
  const minimum = Math.min(MIN_EVIDENCE_CHARS, budget);
  let remaining = Math.max(0, budget - minimum - placeholder.length * payloads.length);
  const serialized = payloads.map((payload) => {
    const candidate = payload && Object.keys(payload).length ? JSON.stringify(payload) : placeholder;
    const extra = Math.max(0, candidate.length - placeholder.length);
    if (extra <= remaining) {
      remaining -= extra;
      return candidate;
    }
    return placeholder;
  });
  const evidenceBudget = Math.max(0, budget - serialized.reduce((sum, item) => sum + item.length, 0));
  return { evidence: boundedEvidence(notes, evidenceBudget), payloads: serialized };
}

/**
 * The question and the plan of a decision call within its budget, the plan as valid JSON of as many whole steps as
 * fit (`_fit_decision_inputs`).
 * @param {string} question
 * @param {{ title: string, steps: object[] }} plan
 * @param {number} systemChars
 * @param {number | null} total
 * @returns {{ question: string, plan: string }}
 * @throws {Error} when the window cannot hold a decision at all
 */
export function fitDecisionInputs(question, plan, systemChars, total) {
  const full = JSON.stringify(plan);
  let minimumQuestion;
  let reserve;
  let planBudget;
  if (total === null || total === undefined) {
    minimumQuestion = Math.min(question.length, MIN_QUESTION_CHARS);
    reserve = 0;
    planBudget = full.length;
  } else {
    const input = Math.max(0, total - systemChars);
    if (input < 2) throw new Error("Loaded model context is too small for a research decision");
    minimumQuestion = Math.min(question.length, MIN_QUESTION_CHARS, Math.max(0, input - 2));
    reserve = Math.min(MIN_EVIDENCE_CHARS, Math.max(0, input - minimumQuestion - 2));
    planBudget = Math.max(0, input - minimumQuestion - reserve);
  }
  let fitted = "{}";
  if (full.length <= planBudget) fitted = full;
  else {
    const steps = Array.isArray(plan.steps) ? plan.steps : [];
    for (let count = 0; count <= steps.length; count += 1) {
      const candidate = JSON.stringify({ title: plan.title || "Research plan", steps: steps.slice(0, count) });
      if (candidate.length > planBudget) break;
      fitted = candidate;
    }
  }
  const questionBudget = trimmableBudget(total, systemChars + fitted.length + reserve, MAX_EVIDENCE_CHARS);
  return { question: question.slice(0, questionBudget), plan: fitted };
}

/**
 * A source catalog cut to whole entries from its end (`_fit_source_catalog`).
 * @param {string} catalog  one entry per line
 * @param {number} maxChars
 * @returns {string}
 */
export function fitSourceCatalog(catalog, maxChars) {
  if (maxChars <= 0) return "";
  if (catalog.length <= maxChars) return catalog;
  const kept = [];
  let used = 0;
  for (const entry of catalog.split(/(?<=\n)/)) {
    used += entry.length;
    if (used > maxChars) break;
    kept.push(entry);
  }
  return kept.join("").trimEnd();
}

/**
 * The web and document catalogs of the synthesis calls, sharing `maxChars` evenly, each cut to whole entries
 * (`_fit_synthesis_catalogs`).
 * @param {string[]} webEntries
 * @param {string[]} documentEntries
 * @param {number} maxChars
 * @returns {[string, string]}
 */
export function fitSynthesisCatalogs(webEntries, documentEntries, maxChars) {
  const limits = waterFill([webEntries.join("\n").length, documentEntries.join("\n").length], maxChars);
  return [webEntries, documentEntries].map((entries, at) => {
    const kept = [];
    let used = -1;
    for (const entry of entries) {
      used += entry.length + 1;
      if (used > limits[at]) break;
      kept.push(entry);
    }
    return kept.join("\n");
  });
}

/**
 * The conversation as the run's calls read it: the user's and the assistant's texts, oldest first, each at most
 * 4,000 characters, the newest kept within 12,000 in all, as JSON (`_research_question_context`).
 * @param {{ role: string, text: string }[]} messages
 * @returns {string}
 */
export function conversationContext(messages) {
  let remaining = MAX_CONTEXT_CHARS;
  const turns = [];
  for (const message of [...messages].reverse()) {
    let text = String(message.text ?? "").trim();
    if (!text || !["user", "assistant"].includes(message.role)) continue;
    text = text.slice(0, MAX_CONTEXT_MESSAGE_CHARS);
    if (text.length > remaining) text = text.slice(0, remaining);
    if (!text) break;
    turns.push({ role: message.role, content: text });
    remaining -= text.length;
    if (remaining <= 0) break;
  }
  return JSON.stringify(turns.reverse());
}
