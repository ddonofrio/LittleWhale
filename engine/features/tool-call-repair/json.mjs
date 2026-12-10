// Reading near-JSON tool-call arguments: strict JSON, the relaxed spelling small models write (single quotes,
// Python literals, trailing commas, unquoted keys, raw control characters, arguments encoded as a JSON string once
// or twice), bracket repair, and whether a text is JSON cut off before its end. Plain functions; they repair syntax
// only, never content, and return null where a repair would have to guess. They do not know tools or schemas
// (coerce.mjs does).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/relaxed_json.py
// (`_strictify`, `relaxed_object_end`, `relaxed_json_object`) and tool_loop_controller.py (`_looks_like_broken_json`,
// `_balanced`, `_repair_json_value`).

/** Python and JSON spellings of the three literals, as JSON writes them. */
const LITERALS = { true: "true", True: "true", false: "false", False: "false", null: "null", None: "null" };

/** Raw control characters a string may not hold, escaped. */
const CONTROL_ESCAPES = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** How many layers of string-encoded JSON are unwrapped (relaxed_json.py `_MAX_STRING_LAYERS`). */
const MAX_STRING_LAYERS = 2;

/** Characters that give a JSON parse error's remainder structure (tool_loop_controller.py `_JSON_STRUCTURAL`). */
const JSON_STRUCTURAL = new Set(["{", "}", "[", "]", ":", ",", '"']);

/**
 * The value strict JSON reads from a text, or undefined when it reads none.
 * @param {string} text
 * @returns {unknown}
 */
export function strictJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The strict-JSON spelling of a near-JSON text, or null when the repair would have to guess.
 * @param {string} text
 * @returns {string | null}
 */
export function strictify(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  let pendingComma = false;
  let pendingSpace = [];
  while (i < n) {
    const c = text[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      (pendingComma ? pendingSpace : out).push(c);
      i += 1;
      continue;
    }
    if (pendingComma) {
      pendingComma = false;
      if (c !== "}" && c !== "]") out.push(",");
      out.push(...pendingSpace);
      pendingSpace = [];
    }
    if (c === ",") {
      pendingComma = true;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      let buf = '"';
      for (;;) {
        if (j >= n) return null; // an unterminated string is cut off, never guessed
        const ch = text[j];
        if (ch === quote) break;
        if (ch === "\\") {
          if (j + 1 >= n) return null;
          const next = text[j + 1];
          buf += quote === "'" && next === "'" ? "'" : text.slice(j, j + 2);
          j += 2;
          continue;
        }
        buf += ch === '"' ? '\\"' : (CONTROL_ESCAPES[ch] ?? ch);
        j += 1;
      }
      out.push(`${buf}"`);
      i = j + 1;
      continue;
    }
    if (/\d/.test(c) || c === "-") {
      let j = i + 1;
      while (j < n && "0123456789eE+-.".includes(text[j])) j += 1;
      out.push(text.slice(i, j));
      i = j;
      continue;
    }
    if (/\p{L}/u.test(c) || c === "_") {
      let j = i + 1;
      while (j < n && (/[\p{L}\p{N}]/u.test(text[j]) || text[j] === "_" || text[j] === "-")) j += 1;
      const word = text.slice(i, j);
      let k = j;
      while (k < n && " \t\r\n".includes(text[k])) k += 1;
      if (k < n && text[k] === ":") out.push(JSON.stringify(word)); // an unquoted key
      else if (Object.hasOwn(LITERALS, word)) out.push(LITERALS[word]);
      else return null; // a bare word that is not a literal is not ours to guess
      i = j;
      continue;
    }
    out.push(c);
    i += 1;
  }
  if (pendingComma) out.push(",");
  return out.join("");
}

/**
 * The index of the `}` that closes the object starting at `start`, reading single- and double-quoted strings as
 * `strictify` reads them, so a brace inside a single-quoted argument never ends the object; null when it does not
 * close, or closes on the wrong bracket.
 * @param {string} text
 * @param {number} start  the index of `{`
 * @returns {number | null}
 */
export function relaxedObjectEnd(text, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "{" || c === "[") depth += 1;
    else if (c === "}" || c === "]") {
      depth -= 1;
      if (depth === 0) return c === "}" ? i : null;
      if (depth < 0) return null;
    }
  }
  return null;
}

/**
 * The argument object a near-JSON text spells, or null: strict JSON first, a JSON string holding an object (encoded
 * once or twice) unwrapped, then the relaxed spelling.
 * @param {unknown} text
 * @returns {Record<string, unknown> | null}
 */
export function relaxedJsonObject(text) {
  if (typeof text !== "string") return null;
  let value = text;
  for (let layer = 0; layer <= MAX_STRING_LAYERS; layer += 1) {
    if (typeof value !== "string") break;
    const stripped = value.trim();
    const strict = strictJson(stripped);
    if (strict !== undefined) {
      value = strict;
      continue;
    }
    if (!stripped.startsWith("{")) return null;
    const repaired = strictify(stripped);
    if (repaired === null) return null;
    const parsed = strictJson(repaired);
    if (parsed === undefined) return null;
    value = parsed;
  }
  return isPlainObject(value) ? value : null;
}

/**
 * Where strict JSON stops reading a text, and why: `{ end: true }` when the input ran out (or the error names no
 * position), else the position and the parser's message.
 * @param {string} text
 * @returns {{ ok: true } | { ok: false, message: string, position: number }}
 */
function strictError(text) {
  try {
    JSON.parse(text);
    return { ok: true };
  } catch (error) {
    const message = String(error?.message ?? "");
    const found = /at position (\d+)/.exec(message);
    return { ok: false, message, position: found ? Number(found[1]) : text.length };
  }
}

/**
 * Whether a text is JSON cut off before its end (it ran out of input, or ends in an unterminated string), as opposed
 * to JSON that is merely malformed: cut-off arguments are never wrapped or repaired.
 * @param {string} raw
 * @returns {boolean}
 */
export function looksCutOff(raw) {
  const text = raw.trim();
  if (!text.startsWith("{") && !text.startsWith("[")) return false;
  const error = strictError(text);
  if (error.ok) return false;
  if (/^Unterminated string/.test(error.message) || error.position >= text.length) return true;
  if (/property name/.test(error.message)) return false;
  if (/non-whitespace character after JSON/.test(error.message)) return false;
  const remainder = text.slice(error.position);
  return remainder.length > 0 && ![...remainder].some((ch) => JSON_STRUCTURAL.has(ch));
}

/** Group 1 is the closing quote; a string may also end the text, with a lone backslash. */
const JSON_STRING = /"(?:[^"\\]|\\.)*(?:(")|\\?$)/gs;
const CLOSER = { "[": "]", "{": "}" };

/** A segment outside strings with each closer made the one the innermost open bracket needs. */
function balanced(segment, opened) {
  let kept = "";
  for (const ch of segment) {
    if (ch === "[" || ch === "{") {
      opened.push(CLOSER[ch]);
      kept += ch;
    } else if (ch === "]" || ch === "}") {
      // The commonest slip: a closer of the wrong kind becomes the right one; a closer with nothing open is dropped.
      if (opened.length) kept += opened.pop();
    } else kept += ch;
  }
  return kept;
}

/**
 * Near-valid JSON whose brackets do not balance, repaired: a closer of the wrong kind becomes the expected one, an
 * open string is closed, missing closers are appended. Undefined when it still does not parse.
 * @param {string} text
 * @returns {unknown}
 */
export function repairBrackets(text) {
  const parts = [];
  const opened = [];
  let cursor = 0;
  let openString = "";
  for (const match of text.matchAll(JSON_STRING)) {
    parts.push(balanced(text.slice(cursor, match.index), opened), match[0]);
    openString = match[1] ? "" : '"';
    cursor = match.index + match[0].length;
  }
  parts.push(balanced(text.slice(cursor), opened), openString, ...opened.reverse());
  // Python's json.loads(strict=False) takes raw control characters inside strings; JSON.parse does not.
  return strictJson(parts.join("").replace(JSON_STRING, (string) => string.replace(/[\n\r\t]/g, (ch) => CONTROL_ESCAPES[ch])));
}
