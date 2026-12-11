// How a text is cut into the passages the knowledge index stores: recursive separators (headings, paragraphs,
// lines, sentences, words, characters), greedy merging up to a token cap, and a token overlap carried from one
// passage into the next. Each passage keeps its character offsets, its line range, and its token count without the
// overlap (what whole-document injection counts). Pure functions; tokens are estimated at four characters each.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/rag/chunking.py (`SEPARATORS`, `_split`,
// `_merge`, `chunk_pages`), with the defaults of studio/backend/core/rag/config.py (`CHUNK_TOKENS`, `CHUNK_OVERLAP`).

/** The separators tried in order (Unsloth Studio `SEPARATORS`). */
export const SEPARATORS = ["\n# ", "\n## ", "\n### ", "\n\n", "\n", ". ", " ", ""];

/** A passage's largest size in tokens, kept under the embedder's 512 (Unsloth Studio `RAG_CHUNK_TOKENS`). */
export const CHUNK_TOKENS = 500;

/** Tokens of the previous passage carried into the next one (Unsloth Studio `RAG_CHUNK_OVERLAP`). */
export const CHUNK_OVERLAP = 64;

/** Characters a token is estimated at, where no tokenizer is reachable (Unsloth Studio's note on a Node port). */
export const CHARS_PER_TOKEN = 4;

/**
 * The estimated tokens of a text.
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  return text ? Math.ceil(text.length / CHARS_PER_TOKEN) : 0;
}

/**
 * Split a text into pieces of at most `maxTokens`, best effort; the pieces joined give the text back (`_split`).
 * @param {string} text
 * @param {string[]} separators
 * @param {number} maxTokens
 * @param {(text: string) => number} count
 * @returns {{ text: string, tokens: number }[]}
 */
export function split(text, separators, maxTokens, count = estimateTokens) {
  const tokens = count(text);
  if (tokens <= maxTokens) return [{ text, tokens }];
  for (let index = 0; index < separators.length; index += 1) {
    const separator = separators[index];
    let parts = separator === "" ? [...text] : text.split(separator);
    if (parts.length <= 1) continue;
    if (separator) parts = [...parts.slice(0, -1).map((part) => part + separator), parts.at(-1)];
    const out = [];
    for (const part of parts) {
      if (!part) continue;
      const size = count(part);
      if (size <= maxTokens) out.push({ text: part, tokens: size });
      else out.push(...split(part, separators.slice(index + 1), maxTokens, count));
    }
    return out;
  }
  const width = Math.max(1, maxTokens * CHARS_PER_TOKEN);
  const out = [];
  for (let at = 0; at < text.length; at += width) out.push({ text: text.slice(at, at + width), tokens: count(text.slice(at, at + width)) });
  return out;
}

/**
 * Merge pieces greedily into passages of at most `maxTokens`, each carrying up to `overlap` tokens of the one before
 * (never so many that the carry and the next piece overflow the cap) (`_merge`).
 * @param {{ text: string, tokens: number }[]} pieces
 * @param {number[]} starts  each piece's character offset
 * @param {number} maxTokens
 * @param {number} overlap
 * @returns {{ text: string, start: number, end: number }[]}
 */
export function merge(pieces, starts, maxTokens, overlap) {
  const chunks = [];
  let buffer = [];
  let bufferStarts = [];
  let bufferTokens = 0;
  const flush = () => {
    const raw = buffer.map((piece) => piece.text).join("");
    const stripped = raw.trim();
    if (!stripped) return;
    const lead = raw.length - raw.trimStart().length;
    const trail = raw.length - raw.trimEnd().length;
    chunks.push({ text: stripped, start: bufferStarts[0] + lead, end: bufferStarts[0] + raw.length - trail });
  };
  pieces.forEach((piece, index) => {
    if (buffer.length && bufferTokens + piece.tokens > maxTokens) {
      flush();
      const carryBudget = Math.min(overlap, Math.max(0, maxTokens - piece.tokens));
      const carry = [];
      const carryStarts = [];
      let run = 0;
      for (let back = buffer.length - 1; back >= 0; back -= 1) {
        if (run + buffer[back].tokens > carryBudget) break;
        carry.unshift(buffer[back]);
        carryStarts.unshift(bufferStarts[back]);
        run += buffer[back].tokens;
      }
      buffer = carry;
      bufferStarts = carryStarts;
      bufferTokens = run;
    }
    buffer.push(piece);
    bufferStarts.push(starts[index]);
    bufferTokens += piece.tokens;
  });
  if (buffer.length) flush();
  return chunks;
}

/**
 * The line (1-based) a character offset is on.
 * @param {number[]} lineStarts  the offset each line starts at
 * @param {number} offset
 * @returns {number}
 */
function lineAt(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lineStarts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/**
 * Cut a text into overlapping passages (`chunk_pages`, for one page).
 * @param {string} text
 * @param {{ maxTokens?: number, overlap?: number, count?: (text: string) => number }} [caps]
 * @returns {{ index: number, text: string, tokens: number, wholeTokens: number, start: number, end: number, startLine: number, endLine: number }[]}
 *   `wholeTokens`: the passage's tokens without what it repeats of the one before
 */
export function chunkText(text, { maxTokens = CHUNK_TOKENS, overlap = CHUNK_OVERLAP, count = estimateTokens } = {}) {
  const source = String(text ?? "");
  const pieces = split(source, SEPARATORS, maxTokens, count);
  const starts = [];
  let cursor = 0;
  for (const piece of pieces) {
    starts.push(cursor);
    cursor += piece.text.length;
  }
  const lineStarts = [0];
  for (let at = source.indexOf("\n"); at >= 0; at = source.indexOf("\n", at + 1)) lineStarts.push(at + 1);
  const out = [];
  let previousEnd = 0;
  for (const chunk of merge(pieces, starts, maxTokens, overlap)) {
    const overlapChars = Math.min(chunk.text.length, Math.max(0, previousEnd - chunk.start));
    const unique = chunk.text.slice(overlapChars).replace(/^[\r\n]+/, "");
    out.push({
      index: out.length,
      text: chunk.text,
      tokens: count(chunk.text),
      wholeTokens: unique === chunk.text ? count(chunk.text) : count(unique),
      start: chunk.start,
      end: chunk.end,
      startLine: lineAt(lineStarts, chunk.start),
      endLine: lineAt(lineStarts, Math.max(chunk.start, chunk.end - 1)),
    });
    previousEnd = Math.max(previousEnd, chunk.end);
  }
  return out;
}
