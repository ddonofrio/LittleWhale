// Reading the loose argument syntaxes some models write instead of JSON: Gemma 4's `{key:<|"|>text<|"|>,n:1}`,
// Python keyword calls `name(path='a', n=1)` (Llama 3's python tag, LFM2), and their nested lists and mappings.
// Plain functions over a text and a position; they do not know tools or dialect markers (parse.mjs does).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/tool_call_parser.py
// (`_gemma_parse_value`, `_gemma_parse_array`, `_gemma_coerce_scalar`, `_llama3_kv_value`, `_parse_llama3_kv_args`).

/** Gemma 4's string delimiter. */
export const GEMMA_QUOTE = '<|"|>';

/** A JSON number literal, as Unsloth's `_GEMMA_JSON_NUMBER_RE` reads one. */
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/**
 * An unquoted scalar as the boolean, number, or null it spells, else the text (quotes around it removed).
 * @param {string} raw
 * @returns {unknown}
 */
export function looseScalar(raw) {
  const text = raw.trim();
  if (!text) return text;
  if (NUMBER.test(text)) {
    const number = Number(text);
    return Number.isFinite(number) ? number : text;
  }
  if (text.length >= 2 && text[0] === text.at(-1) && (text[0] === '"' || text[0] === "'")) return text.slice(1, -1);
  if (text === "true" || text === "True") return true;
  if (text === "false" || text === "False") return false;
  if (text === "null" || text === "None") return null;
  return text;
}

const skipSpace = (text, i) => {
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
};

/** A quoted string at `i`, its escapes read as JSON reads them; `closed` is false when the text ends inside it. */
function quoted(text, i) {
  const quote = text[i];
  let j = i + 1;
  let raw = "";
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\\" && j + 1 < text.length) {
      const next = text[j + 1];
      raw += next === quote && quote === "'" ? "'" : text.slice(j, j + 2);
      j += 2;
      continue;
    }
    if (ch === quote) {
      let value;
      try {
        value = JSON.parse(`"${raw.replaceAll('"', '\\"').replaceAll('\\\\"', '\\"')}"`);
      } catch {
        value = raw;
      }
      return { value, end: j + 1, closed: true };
    }
    raw += ch;
    j += 1;
  }
  return { value: raw, end: text.length, closed: false };
}

/**
 * One value at `i`: a Gemma-quoted or quoted string, a mapping, a list, or a scalar that runs to the next comma or
 * closer at its own depth.
 * @param {string} text
 * @param {number} i
 * @param {{ separator?: ":" | "=" }} [options]  how a mapping's keys meet their values
 * @returns {{ value: unknown, end: number, closed: boolean }}
 */
export function readLoose(text, i, options = {}) {
  i = skipSpace(text, i);
  if (i >= text.length) return { value: "", end: i, closed: false };
  if (text.startsWith(GEMMA_QUOTE, i)) {
    const close = text.indexOf(GEMMA_QUOTE, i + GEMMA_QUOTE.length);
    if (close < 0) return { value: text.slice(i + GEMMA_QUOTE.length), end: text.length, closed: false };
    return { value: text.slice(i + GEMMA_QUOTE.length, close), end: close + GEMMA_QUOTE.length, closed: true };
  }
  const ch = text[i];
  if (ch === '"' || ch === "'") return quoted(text, i);
  if (ch === "{") return readMapping(text, i, ":", "}");
  if (ch === "[" || ch === "(") return readList(text, i, ch === "[" ? "]" : ")");
  let end = i;
  let depth = 0;
  while (end < text.length && !text.startsWith(GEMMA_QUOTE, end)) {
    const c = text[end];
    if (c === "{" || c === "[" || c === "(") depth += 1;
    else if (c === "}" || c === "]" || c === ")") {
      if (depth === 0) break;
      depth -= 1;
    } else if (c === "," && depth === 0) break;
    end += 1;
  }
  if (end === i) return { value: "", end: i + 1, closed: true };
  return { value: looseScalar(text.slice(i, end)), end, closed: true };
}

/** A list at `i` (its opener), up to `closer`. */
function readList(text, i, closer) {
  const items = [];
  let j = i + 1;
  while (j < text.length) {
    while (j < text.length && /[\s,]/.test(text[j])) j += 1;
    if (text[j] === closer) return { value: items, end: j + 1, closed: true };
    if (j >= text.length) break;
    const item = readLoose(text, j);
    items.push(item.value);
    j = item.end;
  }
  return { value: items, end: text.length, closed: false };
}

/**
 * A mapping at `i` (its opener) up to `closer`, keys bare words or quoted, each followed by `separator`.
 * @param {string} text
 * @param {number} i
 * @param {":" | "="} separator
 * @param {string} closer
 * @returns {{ value: Record<string, unknown>, end: number, closed: boolean }}
 */
export function readMapping(text, i, separator, closer) {
  const value = {};
  let j = i + 1;
  while (j < text.length) {
    while (j < text.length && /[\s,]/.test(text[j])) j += 1;
    if (text[j] === closer) return { value, end: j + 1, closed: true };
    if (j >= text.length) break;
    let key;
    if (text[j] === '"' || text[j] === "'") {
      const read = quoted(text, j);
      key = String(read.value);
      j = read.end;
    } else {
      const word = /^[A-Za-z_][\w.\-]*/.exec(text.slice(j));
      if (!word) return { value, end: j, closed: false };
      key = word[0];
      j += key.length;
    }
    j = skipSpace(text, j);
    if (text[j] !== separator && !(separator === ":" && text[j] === "=")) return { value, end: j, closed: false };
    const item = readLoose(text, j + 1);
    value[key] = item.value;
    j = item.end;
  }
  return { value, end: text.length, closed: false };
}

/**
 * Python call syntax at `i`: `name(key=value, ...)`.
 * @param {string} text
 * @param {number} i
 * @returns {{ name: string, args: Record<string, unknown>, end: number, closed: boolean } | null}
 */
export function readPythonCall(text, i) {
  const head = /^\s*([\w.\-]+)\s*\(/.exec(text.slice(i));
  if (!head) return null;
  const read = readMapping(text, i + head[0].length - 1, "=", ")");
  return { name: head[1], args: read.value, end: read.end, closed: read.closed };
}
