// How the knowledge index ranks passages: the full-text query a search sends (each word quoted and joined with OR,
// so the user's text cannot use the full-text syntax), the narrower queries a search of a conversation sends first
// (the identifiers a query names, then its content words), cosine similarity of normalized vectors, Reciprocal Rank
// Fusion of the word and meaning rankings, and the similarity floor. Pure functions.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/rag/retrieval.py (`_rrf`,
// `filter_min_score`), studio/backend/core/rag/store.py (`_match_query`, `_or_terms`, `_ARCHIVE_STOPWORDS`,
// `_is_identifier`, `conversation_match_queries`), and studio/backend/core/rag/config.py (`TOP_K_LEXICAL`,
// `TOP_K_DENSE`, `TOP_K_HYBRID`, `RRF_K`); the ranking of a conversation's focused hits is
// studio/backend/core/rag/conversation_archive.py's `_focused_lexical`.

/** Passages each ranking returns before fusion, and after it (Unsloth Studio `RAG_TOP_K_*`). */
export const TOP_K_LEXICAL = 30;
export const TOP_K_DENSE = 30;
export const TOP_K_HYBRID = 10;

/** Reciprocal Rank Fusion's constant (Unsloth Studio `RAG_RRF_K`). */
export const RRF_K = 60;

const TOKEN = /[\p{L}\p{N}_]+/gu;

/** Words that do not name a conversation's subject (Unsloth Studio `_ARCHIVE_STOPWORDS`); `no` and `not` are left out. */
export const ARCHIVE_STOPWORDS = new Set(`a about all am an and any are as at be been being but by can could did do does doing
for from get give had has have how i if in into is it its just let me my now of
on or please should so tell that the their them then there these they this those to us
was we were what when where which who why will with would you your`.split(/\s+/));

const QUOTED = /"([^"\n]+)"|“([^”\n]+)”|'([^'\n]+)'|`([^`\n]+)`/g;
const HAS_DIGIT = /\p{N}/u;
const HAS_LETTER = /\p{L}/u;

/**
 * The words of a text, lowercased, in order.
 * @param {string} text
 * @returns {string[]}
 */
export function words(text) {
  return String(text ?? "").toLowerCase().match(TOKEN) ?? [];
}

/**
 * A full-text query of quoted terms joined with OR (`_or_terms`).
 * @param {string[]} terms
 * @returns {string}
 */
export function orTerms(terms) {
  return terms.map((term) => `"${term}"`).join(" OR ");
}

/**
 * The full-text query for a user's text: each word quoted, joined with OR; empty when the text has no word
 * (`_match_query`).
 * @param {string} query
 * @returns {string}
 */
export function matchQuery(query) {
  return orTerms(words(query));
}

/**
 * Whether a word of a query names something: it holds `_`, or a digit with a letter (or is a number of three digits
 * or more), or is three letters or more written in capitals in a query that is not all capitals (`_is_identifier`).
 * @param {string} token  lowercased
 * @param {Set<string>} raw  the query's words as written; empty when the query is all capitals
 * @returns {boolean}
 */
export function isIdentifier(token, raw) {
  if (token.includes("_")) return true;
  if (HAS_DIGIT.test(token)) return HAS_LETTER.test(token) || token.length >= 3;
  return token.length >= 3 && raw.has(token.toUpperCase());
}

/**
 * The full-text queries a search of a conversation sends: the identifiers the query names, then its content words,
 * or the content words alone when it names none (`conversation_match_queries`).
 * @param {string} query
 * @returns {string[]}
 */
export function conversationMatchQueries(query) {
  const text = String(query ?? "");
  const tokens = [...new Set(words(text))];
  if (!tokens.length) return [];
  const raw = text === text.toUpperCase() ? new Set() : new Set(text.match(TOKEN) ?? []);
  const identifiers = tokens.filter((token) => isIdentifier(token, raw));
  const quoted = new Set([...text.toLowerCase().matchAll(QUOTED)].flatMap((match) => words(match.slice(1).filter(Boolean).join(""))));
  const content = tokens.filter((token) => !ARCHIVE_STOPWORDS.has(token) || quoted.has(token));
  const permissive = orTerms(content.length ? content : tokens);
  if (!identifiers.length) return [permissive];
  const focused = orTerms(identifiers);
  return focused === permissive ? [focused] : [focused, permissive];
}

/**
 * The ranking of a conversation's word hits: loose hits that also match the identifiers first, then the remaining
 * strict hits, then the other loose hits (`_focused_lexical`).
 * @template {{ id: number }} H
 * @param {H[]} strict  hits of the identifiers' query, best first
 * @param {H[]} loose  hits of the content words' query, best first
 * @returns {H[]}
 */
export function focusedRanking(strict, loose) {
  const strictIds = new Set(strict.map((hit) => hit.id));
  const both = loose.filter((hit) => strictIds.has(hit.id));
  const taken = new Set(both.map((hit) => hit.id));
  const rest = strict.filter((hit) => !taken.has(hit.id));
  for (const hit of rest) taken.add(hit.id);
  return [...both, ...rest, ...loose.filter((hit) => !taken.has(hit.id))];
}

/**
 * A vector scaled to length 1; a zero vector stays zero.
 * @param {ArrayLike<number>} vector
 * @returns {Float32Array}
 */
export function normalize(vector) {
  let sum = 0;
  for (let index = 0; index < vector.length; index += 1) sum += vector[index] * vector[index];
  const length = Math.sqrt(sum);
  const out = new Float32Array(vector.length);
  for (let index = 0; index < vector.length; index += 1) out[index] = length ? vector[index] / length : 0;
  return out;
}

/**
 * The cosine similarity of two vectors.
 * @param {ArrayLike<number>} a
 * @param {ArrayLike<number>} b
 * @returns {number}  0 when either is zero or their lengths differ
 */
export function cosine(a, b) {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let left = 0;
  let right = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index];
    left += a[index] * a[index];
    right += b[index] * b[index];
  }
  return left && right ? dot / Math.sqrt(left * right) : 0;
}

/**
 * Fuse rankings by Reciprocal Rank Fusion: each hit scores the sum of 1 / (k + rank + 1) over the rankings it is in,
 * keeping the word and meaning scores it had; then the floor, then the top `topK` (`_rrf`).
 * @param {{ id: number, lexical?: number | null, dense?: number | null }[][]} rankings  each best first
 * @param {{ k?: number, topK?: number, minDense?: number }} [options]
 * @returns {{ id: number, score: number, lexical: number | null, dense: number | null }[]}
 */
export function fuse(rankings, { k = RRF_K, topK = TOP_K_HYBRID, minDense = 0 } = {}) {
  const fused = new Map();
  for (const ranking of rankings) {
    ranking.forEach((hit, rank) => {
      const known = fused.get(hit.id) ?? { id: hit.id, score: 0, lexical: null, dense: null };
      known.score += 1 / (k + rank + 1);
      known.lexical ??= hit.lexical ?? null;
      known.dense ??= hit.dense ?? null;
      fused.set(hit.id, known);
    });
  }
  return filterMinScore([...fused.values()].sort((a, b) => b.score - a.score), minDense).slice(0, topK);
}

/**
 * Hits whose similarity clears a floor; a hit with no similarity score (found by words alone) is kept
 * (`filter_min_score`).
 * @template {{ dense?: number | null }} H
 * @param {H[]} hits
 * @param {number} minDense
 * @returns {H[]}
 */
export function filterMinScore(hits, minDense) {
  if (!(minDense > 0)) return hits;
  return hits.filter((hit) => hit.dense === null || hit.dense === undefined || hit.dense >= minDense);
}
