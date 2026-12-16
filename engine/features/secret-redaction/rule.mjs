// The secret-redaction rule: which credentials a text holds and the text with each one masked as `[redacted]`. Two
// kinds are masked: what the configured regular expressions match (common key shapes), and the node's own provider
// keys, as literal text. Plain functions of values: the plugin applies the patterns to tool results in the runtime;
// the gateway transform (gateway.mjs) applies the keys, which never reach the runtime, to what a model is sent.
//
// The mask, the two Unsloth Studio patterns, and the hold-back of a credential cut between two chunks of a stream
// are ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8):
// studio/backend/core/inference/tool_loop_controller.py (`_STUDIO_API_KEY_RE`, `_STUDIO_SECRET_MASK`,
// `redact_studio_credentials`) and studio/backend/core/inference/tool_stream_exec.py (`_hold_back_partial_secret`,
// `_SECRET_SCAN_TAIL`, `_SECRET_TERMINATORS`), generalized from Studio's two fixed prefixes to the literal heads of
// the configured patterns.

/** What a credential is replaced with (Studio's `_STUDIO_SECRET_MASK`): it carries no prefix a pattern could match again. */
export const MASK = "[redacted]";

/** Unsloth Studio's two credential shapes: its API keys (hex, 8 or more, since a cut result can end mid-key) and its desktop tokens. */
export const UNSLOTH_PATTERNS = ["sk\\-unsloth-[0-9a-fA-F]{8,}", "desktop-[A-Za-z0-9_-]{40,}"];

/**
 * Common key shapes for the littlewhale preset (`sk\-` is written escaped so a definition holding the patterns never
 * holds the text of a key's prefix, which checks for leaked keys look for): OpenAI-style `sk-` keys (OpenRouter's and Anthropic's included), GitHub tokens, AWS access key ids, Hugging Face tokens. */
export const COMMON_PATTERNS = ["sk\\-[A-Za-z0-9_-]{20,}", "gh[pousr]_[A-Za-z0-9]{36}", "github_pat_[A-Za-z0-9_]{22,}", "AKIA[0-9A-Z]{16}", "hf_[A-Za-z0-9]{30,}"];

/** The shortest provider key masked as literal text: a shorter one would mask ordinary words. */
export const MIN_KEY_LENGTH = 8;

/** How far back from the end of a chunk an open credential is looked for (Studio's `_SECRET_SCAN_TAIL`): a prefix and a generous token. */
export const SCAN_TAIL = 128;

/** Characters that end a credential token (Studio's `_SECRET_TERMINATORS`). */
const TERMINATORS = new Set([" ", "\t", "\r", "\n", '"', "'", "`", ",", ";", ")", "]", "}"]);

/** The characters that end the literal head of a regular expression's source. */
const META = /[\\^$.|?*+()[\]{}]/;

/**
 * The configured patterns as regular expressions, and the ones that are not.
 * @param {string[]} patterns
 * @returns {{ regexes: RegExp[], invalid: string[] }}
 */
export function compilePatterns(patterns = []) {
  const regexes = [];
  const invalid = [];
  for (const source of patterns) {
    try {
      regexes.push(new RegExp(source, "g"));
    } catch {
      invalid.push(source);
    }
  }
  return { regexes, invalid };
}

/**
 * The sentence a user reads about a pattern that is not a regular expression; it is skipped.
 * @param {string} pattern
 * @returns {string}
 */
export function invalidPatternNote(pattern) {
  return `The secret-redaction pattern ${JSON.stringify(pattern)} is not a regular expression, so it masks nothing. Fix it in the harness's options.`;
}

/**
 * A text with every match of the patterns and every literal masked.
 * @param {string} text
 * @param {{ regexes?: RegExp[], literals?: string[] }} masks
 * @returns {{ text: string, count: number }}
 */
export function redact(text, { regexes = [], literals = [] } = {}) {
  let out = String(text);
  let count = 0;
  for (const literal of literals) {
    if (typeof literal !== "string" || literal.length < MIN_KEY_LENGTH || !out.includes(literal)) continue;
    const parts = out.split(literal);
    count += parts.length - 1;
    out = parts.join(MASK);
  }
  for (const regex of regexes) {
    out = out.replace(new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`), () => {
      count += 1;
      return MASK;
    });
  }
  return { text: out, count };
}

/**
 * The fixed text a pattern's matches start with (its source up to the first special character), or "" when it has none.
 * @param {string} source
 * @returns {string}
 */
export function literalHead(source) {
  const at = source.search(META);
  return at < 0 ? source : source.slice(0, at);
}

/**
 * Where a credential still open at the end of a text begins, so the rest is held back until the next chunk; the
 * text's length when nothing is open. A prefix found in the last `SCAN_TAIL` characters with no terminator after it
 * is open, and so is a tail that is itself the start of a prefix (`…sk-unslo`). Studio's `_hold_back_partial_secret`.
 * @param {string} text
 * @param {string[]} prefixes
 * @returns {number}
 */
export function holdBackFrom(text, prefixes) {
  const tailStart = Math.max(0, text.length - SCAN_TAIL);
  const tail = text.slice(tailStart);
  let best = text.length;
  for (const prefix of prefixes) {
    if (!prefix) continue;
    let index = tail.lastIndexOf(prefix);
    while (index !== -1) {
      const absolute = tailStart + index;
      const rest = text.slice(absolute + prefix.length);
      if (![...rest].some((char) => TERMINATORS.has(char))) best = Math.min(best, absolute);
      index = index === 0 ? -1 : tail.lastIndexOf(prefix, index - 1);
    }
  }
  for (const prefix of prefixes) {
    for (let length = Math.min(prefix.length - 1, text.length); length > 0; length -= 1) {
      if (text.endsWith(prefix.slice(0, length))) {
        best = Math.min(best, text.length - length);
        break;
      }
    }
  }
  return best;
}

/**
 * A masker for a text that arrives in chunks: each chunk's safe part comes out masked, and a credential cut at its
 * end is carried into the next chunk, so no half of a key is shown before the whole can be matched. Studio's
 * `_masked` in tool_stream_exec.py.
 * @param {{ regexes?: RegExp[], literals?: string[] }} masks
 * @returns {{ push: (chunk: string) => string, end: () => string }}
 */
export function createStreamMasker(masks) {
  const prefixes = [...(masks.regexes ?? []).map((regex) => literalHead(regex.source)), ...(masks.literals ?? []).filter((literal) => literal.length >= MIN_KEY_LENGTH)].filter(Boolean);
  let carry = "";
  return {
    push(chunk) {
      const combined = carry + chunk;
      const split = holdBackFrom(combined, prefixes);
      carry = combined.slice(split);
      return redact(combined.slice(0, split), masks).text;
    },
    end() {
      const rest = redact(carry, masks).text;
      carry = "";
      return rest;
    },
  };
}

/** The parts of a message that hold text: Chat Completions' `text`, Responses' `input_text` and `output_text`. */
const TEXT_PARTS = new Set(["text", "input_text", "output_text"]);

/**
 * A request body with the literals masked in place, in every message's text: the `messages` of an OpenAI Chat
 * Completions request, and the `input` items of an OpenAI Responses request (a message's text, a tool result's output). Other formats are left as they are.
 * @param {{ messages?: { content?: unknown }[], input?: unknown }} body
 * @param {string[]} literals
 * @returns {number}  how many were masked
 */
export function redactMessages(body, literals) {
  let count = 0;
  const mask = (text) => {
    const out = redact(text, { literals });
    count += out.count;
    return out.text;
  };
  /** A content in place: a string, or the text parts of a list of parts. */
  const content = (holder, key) => {
    if (typeof holder[key] === "string") holder[key] = mask(holder[key]);
    else if (Array.isArray(holder[key])) {
      for (const part of holder[key]) if (TEXT_PARTS.has(part?.type) && typeof part.text === "string") part.text = mask(part.text);
    }
  };
  for (const message of Array.isArray(body?.messages) ? body.messages : []) if (message) content(message, "content");
  for (const item of Array.isArray(body?.input) ? body.input : []) {
    if (!item || typeof item !== "object") continue;
    if (item.type === "function_call_output") content(item, "output");
    else if (item.type === undefined || item.type === "message") content(item, "content");
  }
  return count;
}
