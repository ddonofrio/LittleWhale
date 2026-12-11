// Checking a research report's citations against the sources the run gathered, as plain functions: a model-written
// Sources or References section and all after it is cut; a Markdown link, an autolink, a numbered `[n]`, or a bare
// address that names a gathered source becomes `[catalog title](address)`; any other link keeps only its text, and
// any other address is removed. Code is left as written. `[Document: …]` and `[MCP: …]` citations stay only when
// the run gathered that document. The run appends the sources itself (run.mjs).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/research/citations.py
// (`_validate_report`, `_validate_masked_sources`, `_trim_url_tail`, `_citation_title`, the patterns, and the
// placeholders). Studio finds code with a CommonMark parser (markdown-it); this module masks fenced blocks and
// backtick code spans with a scanner of its own, and leaves indented code blocks to be validated as prose.
import { escapeLinkDestination } from "./redaction.mjs";

const DOCUMENT_CITATION = /\[(?:Document|MCP):[^[\]]*(?:\[[^[\]]*\][^[\]]*)*\]/g;
const MARKDOWN_LINK_START = /\[([^\]\n]+)\]\((https?:\/\/)/gi;
const SOURCES_HEADING = /^(?:#{1,6}\s+|\*\*)?(?:Sources?|References?|Bibliography|Works\s+Cited|Source\s+List)(?:\*\*)?\s*$/im;
const NUMBERED_CITATION = /(?<!\^)\[(\d+)]/g;
const AUTOLINK = /<(https?:\/\/[^>\s]+)>/gi;
const RAW_URL = /https?:\/\/[^\s<>\x00]+/gi;
const PLACEHOLDER = /\x00(?:research-code|research-citation)-[0-9]+\x00/g;
const CODE_PLACEHOLDER = /\x00research-code-[0-9]+\x00/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const MERMAID = /^mermaid\b/i;

/**
 * A source's title as a citation shows it, without brackets, which would make it unmatchable (`_citation_title`).
 * @param {{ title?: string }} source
 * @param {string} fallback
 * @returns {string}
 */
export function citationTitle(source, fallback) {
  const title = String(source?.title || fallback).replace(/[[\]]/g, "").trim();
  return title || fallback;
}

/**
 * An address with trailing prose punctuation and unmatched `)` removed, as GFM autolinks do (`_trim_url_tail`).
 * @param {string} raw
 * @returns {string}
 */
export function trimUrlTail(raw) {
  let end = raw.length;
  const opening = (raw.match(/\(/g) ?? []).length;
  let closing = (raw.match(/\)/g) ?? []).length;
  while (end) {
    const ch = raw[end - 1];
    if (ch === ")") {
      if (closing <= opening) break;
      closing -= 1;
    } else if (!".,;:!?".includes(ch)) break;
    end -= 1;
  }
  return raw.slice(0, end);
}

const placeholder = (kind, index) => `\x00${kind}-${index}\x00`;

/**
 * The text with its code fences and code spans replaced by placeholders kept in `placeholders`; NUL characters the
 * model wrote become U+FFFD first, so no copy can pass as a placeholder. A mermaid fence is validated, not masked.
 * @param {string} text
 * @param {Map<string, string>} placeholders
 * @returns {string}
 */
export function maskCode(text, placeholders) {
  const source = String(text).replace(/\x00/g, "�");
  const lines = source.split(/(?<=\n)/);
  const out = [];
  let fence = null;
  let block = [];
  const mask = (code) => {
    const token = placeholder("research-code", placeholders.size);
    placeholders.set(token, code);
    return token;
  };
  let prose = "";
  const flushProse = () => {
    out.push(maskSpans(prose, mask));
    prose = "";
  };
  for (const line of lines) {
    const content = line.replace(/\r?\n$/, "");
    if (fence) {
      block.push(line);
      const close = FENCE.exec(content);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length && !close[2].trim()) {
        const code = block.join("");
        const trimmed = code.replace(/[\r\n]+$/, "");
        out.push(fence.mermaid ? maskSpans(code, mask) : mask(trimmed) + code.slice(trimmed.length));
        fence = null;
        block = [];
      }
      continue;
    }
    const open = FENCE.exec(content);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      flushProse();
      fence = { char: open[1][0], length: open[1].length, mermaid: MERMAID.test(open[2].trim()) };
      block = [line];
      continue;
    }
    prose += line;
  }
  if (fence) {
    const code = block.join("");
    out.push(fence.mermaid ? maskSpans(code, mask) : mask(code));
  }
  flushProse();
  return out.join("");
}

/** Prose with each backtick code span masked: a run of n backticks up to the next run of exactly n, within a paragraph. */
function maskSpans(text, mask) {
  let out = "";
  let at = 0;
  const runs = /`+/g;
  let match;
  while ((match = runs.exec(text))) {
    const length = match[0].length;
    const start = match.index;
    const closing = new RegExp(`(?<!\`)\`{${length}}(?!\`)`, "g");
    closing.lastIndex = start + length;
    let end = null;
    let found;
    while ((found = closing.exec(text))) {
      if (/\n[ \t]*\n/.test(text.slice(start, found.index))) break;
      end = found.index + length;
      break;
    }
    if (end === null) continue;
    out += text.slice(at, start) + mask(text.slice(start, end));
    at = end;
    runs.lastIndex = end;
  }
  return out + text.slice(at);
}

/**
 * A text with its placeholders put back.
 * @param {string} text
 * @param {Map<string, string>} placeholders
 * @returns {string}
 */
export function restorePlaceholders(text, placeholders) {
  if (!placeholders.size) return text;
  return text.replace(PLACEHOLDER, (token) => placeholders.get(token) ?? token.replace(/\x00/g, "�"));
}

/** `_validate_masked_sources`: the masked report with its web citations checked against the catalog. */
function validateMaskedSources(report, sources, placeholders) {
  const byUrl = new Map();
  for (const source of sources) if (source?.url && !byUrl.has(String(source.url))) byUrl.set(String(source.url), source);
  const urls = [...byUrl.keys()];
  const heading = SOURCES_HEADING.exec(report);
  if (heading) report = report.slice(0, heading.index);

  const catalogUrl = (url) => {
    const lowered = url.replace(/^https?:\/\//i, (scheme) => scheme.toLowerCase());
    return byUrl.has(url) ? url : byUrl.has(lowered) ? lowered : null;
  };
  const citation = (raw) => {
    const url = catalogUrl(raw);
    if (url === null) return null;
    const title = citationTitle(byUrl.get(url), url).replace(/(\\*)\|/g, "$1$1\\|");
    const token = placeholder("research-citation", placeholders.size);
    placeholders.set(token, `[${title}](${escapeLinkDestination(url)})`);
    return token;
  };

  const replaceMarkdownLinks = (text) => {
    let out = "";
    let cursor = 0;
    MARKDOWN_LINK_START.lastIndex = 0;
    let match;
    while ((match = MARKDOWN_LINK_START.exec(text))) {
      const destinationStart = match.index + match[0].length - match[2].length;
      let index = match.index + match[0].length;
      let depth = 0;
      let escaped = false;
      let close = null;
      let destinationEnd = null;
      while (index < text.length) {
        const ch = text[index];
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (/\s/.test(ch)) {
          if (depth !== 0) break;
          destinationEnd = index;
          let titleStart = index;
          while (titleStart < text.length && /\s/.test(text[titleStart])) titleStart += 1;
          if (titleStart < text.length && (text[titleStart] === '"' || text[titleStart] === "'")) {
            const quote = text[titleStart];
            let titleEnd = titleStart + 1;
            let titleEscaped = false;
            while (titleEnd < text.length) {
              if (titleEscaped) titleEscaped = false;
              else if (text[titleEnd] === "\\") titleEscaped = true;
              else if (text[titleEnd] === quote) break;
              titleEnd += 1;
            }
            if (titleEnd >= text.length) break;
            titleStart = titleEnd + 1;
            while (titleStart < text.length && /\s/.test(text[titleStart])) titleStart += 1;
          }
          if (titleStart < text.length && text[titleStart] === ")") close = titleStart;
          break;
        } else if (ch === "(") depth += 1;
        else if (ch === ")") {
          if (depth === 0) {
            close = index;
            destinationEnd = index;
            break;
          }
          depth -= 1;
        }
        index += 1;
      }
      if (close === null) {
        out += text.slice(cursor, match.index) + match[1].trim();
        cursor = index;
        MARKDOWN_LINK_START.lastIndex = Math.max(index, match.index + 1);
        continue;
      }
      const url = text.slice(destinationStart, destinationEnd).replace(/\\\(/g, "(").replace(/\\\)/g, ")");
      out += text.slice(cursor, match.index) + (citation(url) ?? match[1].trim());
      cursor = close + 1;
      MARKDOWN_LINK_START.lastIndex = cursor;
    }
    return out + text.slice(cursor);
  };

  let validated = replaceMarkdownLinks(report);
  validated = validated.replace(AUTOLINK, (_whole, url) => citation(url) ?? url);
  validated = validated.replace(NUMBERED_CITATION, (whole, number) => {
    const index = Number(number) - 1;
    return index >= 0 && index < urls.length ? (citation(urls[index]) ?? whole) : whole;
  });
  validated = validated.replace(RAW_URL, (raw) => {
    const core = trimUrlTail(raw);
    if (catalogUrl(core)) return (citation(core) ?? core) + raw.slice(core.length);
    return raw.slice(core.length);
  });
  return validated.trim();
}

/** `_validate_masked_document_sources`: document and MCP citations kept only when allowed. */
function validateMaskedDocumentSources(report, allowed, placeholders) {
  return report.replace(DOCUMENT_CITATION, (whole) => {
    if (allowed.has(restorePlaceholders(whole, placeholders))) return whole;
    return (whole.match(CODE_PLACEHOLDER) ?? []).join("");
  });
}

/**
 * A report with its citations checked (`_validate_report`): only gathered web sources stay cited, in the catalog's
 * words; model-written source lists are cut; document citations stay only when in `documentCitations`.
 * @param {string} report
 * @param {{ url: string, title?: string }[]} sources
 * @param {string[]} [documentCitations]  the exact `[Document: …]` and `[MCP: …]` citations the run allows
 * @returns {string}
 */
export function validateReport(report, sources, documentCitations = []) {
  const placeholders = new Map();
  let validated = validateMaskedSources(maskCode(report, placeholders), sources, placeholders);
  validated = validateMaskedDocumentSources(validated, new Set(documentCitations), placeholders);
  return restorePlaceholders(validated, placeholders);
}
