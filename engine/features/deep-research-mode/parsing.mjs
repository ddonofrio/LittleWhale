// Reading what a small model wrote during a research run, as plain functions: the plan, each step's decision
// (search, fetch, or finish, with its research state), the synthesis audit, and the report after its boundary
// marker. JSON is recovered from prose around it or from the reasoning; what it says is checked against the run
// (a fetched address must be a gathered source the website policy allows; a query is cleaned before it is used).
// Also the addresses a question links to, which the run reads first.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/research/parsing.py (all of it but the
// streamed plan titles) and studio/backend/core/research_runs.py (`_select_synthesis_report`,
// `_synthesis_needs_recovery`, `_QUESTION_URL`, `_question_url`, `_next_unused_seed_action`).
import { urlRefusal } from "../network-egress/rule.mjs";
import { trimUrlTail } from "./citations.mjs";
import { REPORT_BOUNDARY_MARKER, sanitizePublicQuery } from "./redaction.mjs";

const MARKDOWN_FENCE = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])[ \t]+|>[ \t]?)*(`{3,}|~{3,})/;
const QUESTION_URL = /https?:\/\/[^\s<>"`\x00[\]{}|\\^«»‘-‟　-〿＀-￯]+/gi;
const QUESTION_URL_PAIRS = new Set(['""', "``", "<>"]);

/**
 * The JSON object that starts at `start` of a text, as JSON.parse reads it, with the index after it; like Python's
 * `JSONDecoder.raw_decode` for an object.
 * @param {string} text
 * @param {number} start  the index of a `{`
 * @returns {{ value: unknown, end: number }}
 * @throws {SyntaxError} when no complete JSON value starts there
 */
export function jsonObjectAt(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const ch = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0) return { value: JSON.parse(text.slice(start, index + 1)), end: index + 1 };
    }
  }
  throw new SyntaxError("Unterminated JSON object");
}

/** Every JSON object a text holds, read from each `{`, each validated; the errors of those that failed. */
function validObjects(candidate, validate) {
  const valid = [];
  let lastError = null;
  for (let index = candidate.indexOf("{"); index !== -1; index = candidate.indexOf("{", index + 1)) {
    try {
      const { value } = jsonObjectAt(candidate, index);
      if (value && typeof value === "object" && !Array.isArray(value)) valid.push(validate(value));
    } catch (error) {
      lastError = error;
    }
  }
  return { valid, lastError };
}

/**
 * A plan as the run keeps it (`_validate_plan`): its title (at most 200 characters) and at most `maxSteps` steps,
 * each with a title and a cleaned query; steps whose query holds only private data are dropped.
 * @param {object} value
 * @param {number} maxSteps
 * @returns {{ title: string, steps: { title: string, query: string }[] }}
 * @throws {Error} when no valid step remains
 */
export function validatePlan(value, maxSteps) {
  const rawSteps = value?.steps;
  if (!Array.isArray(rawSteps) || !rawSteps.length) throw new Error("Planner returned no steps");
  const steps = [];
  for (const raw of rawSteps.slice(0, maxSteps)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const title = String(raw.title ?? "").trim().slice(0, 200);
    const rawQuery = String(raw.query || title).trim();
    if (!title || !rawQuery) continue;
    try {
      steps.push({ title, query: sanitizePublicQuery(rawQuery) });
    } catch {
      // A step whose query holds only private data is dropped.
    }
  }
  if (!steps.length) throw new Error("Planner returned no valid steps");
  return { title: String(value.title || "Research plan").trim().slice(0, 200), steps };
}

/**
 * The plan of a planner's answer: the last valid plan in its text, else in its reasoning (`_parse_and_validate_plan`).
 * @param {string} response
 * @param {string} reasoning
 * @param {number} maxSteps
 * @returns {{ title: string, steps: { title: string, query: string }[] }}
 * @throws {Error} the last error, or "Planner did not return a JSON object"
 */
export function parsePlan(response, reasoning, maxSteps) {
  let lastError = null;
  for (const candidate of [response, reasoning]) {
    if (!String(candidate ?? "").trim()) continue;
    const { valid, lastError: error } = validObjects(String(candidate), (value) => validatePlan(value, maxSteps));
    if (error) lastError = error;
    if (valid.length) return valid.at(-1);
  }
  throw lastError ?? new Error("Planner did not return a JSON object");
}

/**
 * A user's edit of a plan, written as one step per line: `title: query`, `title | query`, or just the query; list
 * markers and numbers before a line are dropped.
 * @param {string} text
 * @param {string} title  the plan's title
 * @param {number} maxSteps
 * @returns {{ title: string, steps: { title: string, query: string }[] }}
 * @throws {Error} when no valid step remains
 */
export function parseEditedPlan(text, title, maxSteps) {
  const steps = String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/, "").trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\s+\|\s+|:\s+/);
      return parts.length > 1 ? { title: parts[0].trim(), query: parts.slice(1).join(" ").trim() } : { title: line, query: line };
    });
  return validatePlan({ title, steps }, maxSteps);
}

/**
 * A research state as the run keeps it (`_normalize_research_state`): summary ≤ 4000, ≤ 8 gaps and unsupported
 * claims of ≤ 400 each, next bridge ≤ 800; empty fields left out.
 * @param {unknown} value
 * @returns {{ summary?: string, gaps?: string[], unsupportedClaims?: string[], nextBridge?: string }}
 */
export function normalizeResearchState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const shortList = (name, limit) => (Array.isArray(value[name]) ? value[name].slice(0, limit).map((item) => String(item).trim().slice(0, 400)).filter(Boolean) : []);
  const state = {
    summary: String(value.summary ?? "").trim().slice(0, 4000),
    gaps: shortList("gaps", 8),
    unsupportedClaims: shortList("unsupportedClaims", 8),
    nextBridge: String(value.nextBridge ?? "").trim().slice(0, 800),
  };
  return Object.fromEntries(Object.entries(state).filter(([, item]) => (Array.isArray(item) ? item.length : item)));
}

/**
 * One decision, checked (`_validate_agent_action`): a search with a cleaned query; a fetch of a gathered address the
 * policy allows; or finish.
 * @param {object} value
 * @param {Set<string>} allowedUrls  the gathered sources' addresses
 * @param {{ allowed: string[], blocked: string[] }} policy
 * @returns {{ action: "search" | "fetch" | "finish", title: string, query?: string, url?: string, researchState?: object }}
 * @throws {Error} naming what is wrong
 */
export function validateAction(value, allowedUrls, policy) {
  const action = String(value?.action ?? "").trim().toLowerCase();
  const title = (String(value?.title ?? "").trim() || "Researching").slice(0, 200);
  const state = normalizeResearchState(value?.researchState);
  const withState = (entry) => (Object.keys(state).length ? { ...entry, researchState: state } : entry);
  if (action === "search") {
    const query = String(value.query ?? "").trim();
    if (!query) throw new Error("Research agent returned an empty search query");
    return withState({ action, title, query: sanitizePublicQuery(query) });
  }
  if (action === "fetch") {
    const url = String(value.url ?? "").trim();
    if (!allowedUrls.has(url)) throw new Error("Research agent selected an unknown URL");
    const refusal = urlRefusal(url, policy);
    if (refusal) throw new Error(refusal);
    return withState({ action, title, url });
  }
  if (action === "finish") return withState({ action, title });
  throw new Error("Research agent returned an unsupported action");
}

/**
 * The decision of a decision call's answer: the last valid one in its text, else in its reasoning
 * (`_parse_and_validate_action`).
 * @param {string} response
 * @param {string} reasoning
 * @param {Set<string>} allowedUrls
 * @param {{ allowed: string[], blocked: string[] }} policy
 * @returns {ReturnType<typeof validateAction>}
 * @throws {Error}
 */
export function parseAction(response, reasoning, allowedUrls, policy) {
  let lastError = null;
  for (const candidate of [response, reasoning]) {
    const { valid, lastError: error } = validObjects(String(candidate ?? ""), (value) => validateAction(value, allowedUrls, policy));
    if (error) lastError = error;
    if (valid.length) return valid.at(-1);
  }
  throw lastError ?? new Error("Research agent did not return a JSON action");
}

/**
 * The next plan step whose cleaned query was not searched yet, as a search decision, or null
 * (`_next_unused_seed_action`).
 * @param {{ steps: { title?: string, query?: string }[] }} plan
 * @param {Set<string>} usedQueries
 * @returns {{ action: "search", title: string, query: string } | null}
 */
export function nextPlanStep(plan, usedQueries) {
  for (const seed of plan?.steps ?? []) {
    let query;
    try {
      query = sanitizePublicQuery(String(seed.query || seed.title || ""));
    } catch {
      continue;
    }
    if (usedQueries.has(query)) continue;
    return { action: "search", title: String(seed.title || "Plan follow-up").slice(0, 200), query };
  }
  return null;
}

/**
 * The first JSON object of a text, a code fence around it allowed (`_parse_json_object`).
 * @param {string} text
 * @returns {object}
 * @throws {Error}
 */
export function parseJsonObject(text) {
  let body = String(text).trim();
  if (body.startsWith("```")) body = body.replace(/^```(?:json)?\s*|\s*```$/gi, "");
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Planner did not return a JSON object");
  const value = JSON.parse(body.slice(start, end + 1));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Planner response must be an object");
  return value;
}

/**
 * A synthesis audit as the run keeps it (`_normalize_synthesis_audit`): its lists bounded, and a supported claim kept
 * only when it names a gathered source or an allowed document citation.
 * @param {unknown} value
 * @param {Set<string>} sourceUrls
 * @param {Set<string>} documentCitations
 * @returns {object}
 */
export function normalizeAudit(value, sourceUrls, documentCitations) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const shortList = (name, limit, itemLimit = 500) => (Array.isArray(value[name]) ? value[name].slice(0, limit).map((item) => String(item).trim().slice(0, itemLimit)).filter(Boolean) : []);
  const allowedList = (raw, allowed) => {
    const values = [];
    if (!Array.isArray(raw)) return values;
    for (const item of raw) {
      const text = String(item).trim();
      if (allowed.has(text) && !values.includes(text)) values.push(text);
      if (values.length === 8) break;
    }
    return values;
  };
  const supportedClaims = [];
  if (Array.isArray(value.supportedClaims)) {
    for (const item of value.supportedClaims.slice(0, 20)) {
      if (!item || typeof item !== "object") continue;
      const claim = String(item.claim ?? "").trim().slice(0, 500);
      const urls = allowedList(item.sourceUrls, sourceUrls);
      const documents = allowedList(item.documentCitations, documentCitations);
      if (claim && (urls.length || documents.length)) supportedClaims.push({ claim, ...(urls.length ? { sourceUrls: urls } : {}), ...(documents.length ? { documentCitations: documents } : {}) });
    }
  }
  const audit = {
    thesis: String(value.thesis ?? "").trim().slice(0, 2000),
    outline: shortList("outline", 16),
    supportedClaims,
    designInferences: shortList("designInferences", 16),
    unsupportedPrecision: shortList("unsupportedPrecision", 16),
    contradictions: shortList("contradictions", 12),
    missingDimensions: shortList("missingDimensions", 12),
  };
  return Object.fromEntries(Object.entries(audit).filter(([, item]) => (Array.isArray(item) ? item.length : item)));
}

/**
 * The text after the last line that holds only the report boundary, outside code fences, or null when no such line
 * exists (`_report_after_boundary`).
 * @param {string} text
 * @param {string} [boundary]
 * @returns {string | null}
 */
export function reportAfterBoundary(text, boundary = REPORT_BOUNDARY_MARKER) {
  const lines = String(text ?? "").split(/(?<=\n)/);
  let fenceChar = null;
  let fenceLength = 0;
  let boundaryLine = null;
  lines.forEach((line, index) => {
    const content = line.replace(/\r?\n$/, "");
    const fence = MARKDOWN_FENCE.exec(content);
    if (fenceChar !== null) {
      if (fence && fence[1][0] === fenceChar && fence[1].length >= fenceLength && !content.slice(fence[0].length).trim()) {
        fenceChar = null;
        fenceLength = 0;
      }
      return;
    }
    if (fence) {
      if (fence[1][0] === "`" && content.slice(fence[0].length).includes("`")) return;
      fenceChar = fence[1][0];
      fenceLength = fence[1].length;
      return;
    }
    const prefix = /^[ \t]*/.exec(content)[0];
    const indentation = prefix.replace(/\t/g, "    ").length;
    if (indentation <= 3 && content.slice(prefix.length).trim().replace(/^`+|`+$/g, "").trim() === boundary) boundaryLine = index;
  });
  if (boundaryLine === null) return null;
  return lines.slice(boundaryLine + 1).join("").trim();
}

/**
 * The report of a report call: what follows the boundary in its text, else in its reasoning, else the whole text
 * (`_select_synthesis_report`).
 * @param {string} content
 * @param {string} reasoning
 * @returns {string}
 */
export function selectReport(content, reasoning) {
  const fromContent = reportAfterBoundary(content);
  if (fromContent) return fromContent;
  const fromReasoning = reportAfterBoundary(reasoning);
  if (fromContent === "") return fromReasoning || "";
  if (String(content ?? "").trim()) return String(content).trim();
  return fromReasoning || "";
}

/**
 * Whether a report call needs the recovery call: it was cut by the token limit, or no report came
 * (`_synthesis_needs_recovery`).
 * @param {string} report
 * @param {string | null} finish  `stop`, `length`, or another reason
 * @returns {boolean}
 */
export function needsRecovery(report, finish) {
  return finish === "length" || !report;
}

/**
 * The addresses a question links to, each once, trimmed as GFM trims an autolink and of the closing half of a
 * quote or emphasis that opens it (`_QUESTION_URL`, `_question_url`).
 * @param {string} question
 * @returns {string[]}
 */
export function questionUrls(question) {
  const text = String(question ?? "");
  const found = [];
  for (const match of text.matchAll(QUESTION_URL)) {
    const opener = text.slice(0, match.index);
    const [scheme, ...rest] = match[0].split(":");
    let url = `${scheme.toLowerCase()}:${rest.join(":")}`;
    if (opener.endsWith("](")) {
      let depth = 0;
      for (let index = 0; index < url.length; index += 1) {
        depth += (url[index] === "(") - (url[index] === ")");
        if (depth < 0) {
          url = url.slice(0, index);
          break;
        }
      }
    } else if (!QUESTION_URL_PAIRS.has(opener.slice(-1) + text.slice(match.index + match[0].length, match.index + match[0].length + 1))) {
      let closer = [...opener.slice(opener.replace(/[*_~']+$/, "").length)].reverse().join("");
      for (;;) {
        let trimmed = trimUrlTail(url);
        if (closer && trimmed.endsWith(closer)) {
          trimmed = trimmed.slice(0, -closer.length);
          closer = "";
        }
        if (trimmed === url) break;
        url = trimmed;
      }
    }
    if (!found.includes(url)) found.push(url);
  }
  return found;
}
