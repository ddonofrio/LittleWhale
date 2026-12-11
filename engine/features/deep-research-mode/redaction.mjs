// Fencing what comes back from the web in a research run's prompts, as plain functions: untrusted text loses the
// power to close the prompt's blocks or move the report's boundary marker, and a link destination cannot close its
// citation. Cleaning a query is the web-search feature's (query.mjs), re-exported here for the run's modules.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/research/redaction.py
// (`_shield_untrusted`, `_escape_link_destination`, `_PROMPT_DELIMITER_TAGS`, `_REPORT_BOUNDARY_TAG`).
export { luhnValid, MAX_QUERY_CHARS, PRIVATE_QUERY_ERROR, sanitizePublicQuery } from "../web-search/query.mjs";

/** The report boundary the report call prints before the report (Unsloth `_REPORT_BOUNDARY_MARKER`). */
export const REPORT_BOUNDARY_MARKER = "<!-- UNSLOTH_FINAL_REPORT -->";

/** Wrapper tags escaped inside untrusted text, so it cannot close a block early (`_PROMPT_DELIMITER_TAGS`). */
const PROMPT_DELIMITER_TAGS = /<\/?\s*(?:untrusted_web_evidence|untrusted_evidence|source_catalog|document_source_catalog|conversation_context_json|research_question|approved_plan|untrusted_research_state_json|research_state_json|untrusted_query_history_json|query_history_json|untrusted_synthesis_audit_json|synthesis_audit_json)\s*>/gi;

/** The report boundary inside untrusted text (`_REPORT_BOUNDARY_TAG`). */
const REPORT_BOUNDARY_TAG = /<!--\s*UNSLOTH_FINAL_REPORT\s*-->/g;

/**
 * Untrusted text whose wrapper tags and report boundary are HTML-escaped, so fetched content cannot close a prompt
 * block or move the start of the report (`_shield_untrusted`).
 * @param {string} text
 * @returns {string}
 */
export function shieldUntrusted(text) {
  if (!text) return text;
  const escape = (match) => match.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return String(text).replace(PROMPT_DELIMITER_TAGS, escape).replace(REPORT_BOUNDARY_TAG, escape);
}

/**
 * A link destination whose unbalanced `)` and backslashes are escaped, so a source address cannot close the
 * citation and inject a link (`_escape_link_destination`).
 * @param {string} url
 * @returns {string}
 */
export function escapeLinkDestination(url) {
  let out = "";
  let depth = 0;
  for (const ch of String(url)) {
    if (ch === "\\") out += "\\\\";
    else if (ch === "(") {
      depth += 1;
      out += ch;
    } else if (ch === ")" && depth === 0) out += "\\)";
    else {
      if (ch === ")") depth -= 1;
      out += ch;
    }
  }
  return out;
}
