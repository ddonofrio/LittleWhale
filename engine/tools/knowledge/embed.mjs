// The rules of the `embed` tool: which arguments it takes, and what it returns, vectors in order or, with a query,
// the texts ranked by cosine similarity to it. Pure functions; the vectors come from the knowledge index's `embed`.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), its MCP server's `embed` tool (studio_mcp/tools/text.py,
// as tools/vendor/unsloth-studio/knowledge/embed.json and its prompt record it): up to 2048 texts, `query` ranking
// them instead of returning vectors with one slot taken by the query, `top_k` 10 by default and only with a query.
import { cosine } from "./retrieval.mjs";

/** The most texts one call embeds (Unsloth Studio `MAX_EMBED_INPUTS`). */
export const MAX_EMBED_INPUTS = 2048;

/** Matches returned with a query when top_k is left out (Unsloth Studio). */
export const DEFAULT_TOP_K = 10;

/**
 * What is wrong with an embed call's arguments, as a sentence the model can act on, or null.
 * @param {{ texts?: unknown, query?: unknown, top_k?: unknown }} args
 * @returns {string | null}
 */
export function embedProblem({ texts, query, top_k: topK }) {
  if (!Array.isArray(texts) || !texts.length) return "texts must be a list of at least one text.";
  if (texts.some((text) => typeof text !== "string")) return "Every item of texts must be a string.";
  const hasQuery = typeof query === "string" && query.length > 0;
  const cap = hasQuery ? MAX_EMBED_INPUTS - 1 : MAX_EMBED_INPUTS;
  if (texts.length > cap) return `texts holds ${texts.length} texts; send at most ${cap}${hasQuery ? " with a query" : ""}, in several calls if needed.`;
  if (topK !== undefined && topK !== null && !hasQuery) return "top_k needs a query: it says how many of the texts ranked against the query to return.";
  if (topK !== undefined && topK !== null && (!Number.isInteger(topK) || topK < 1)) return "top_k must be a whole number of 1 or more.";
  return null;
}

/**
 * The texts ranked by cosine similarity to the query, best first, at most `topK`.
 * @param {string[]} texts
 * @param {number[][]} vectors  one per text
 * @param {number[]} queryVector
 * @param {number} [topK]
 * @returns {{ index: number, score: number, text: string }[]}
 */
export function rankTexts(texts, vectors, queryVector, topK = DEFAULT_TOP_K) {
  return texts
    .map((text, index) => ({ index, score: Math.round(cosine(vectors[index], queryVector) * 1e6) / 1e6, text }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, topK);
}

/**
 * What an embed call returns: the vectors in order, or with a query the best matches and no vectors.
 * @param {{ texts: string[], query?: string, top_k?: number }} args
 * @param {{ model: string, vectors: number[][] }} embedded  the texts' vectors, then the query's when there is one
 * @returns {{ model: string, dimensions: number, embeddings: number[][] } | { model: string, matches: { index: number, score: number, text: string }[] }}
 */
export function embedResult(args, embedded) {
  if (args.query) {
    const vectors = embedded.vectors.slice(0, args.texts.length);
    return { model: embedded.model, matches: rankTexts(args.texts, vectors, embedded.vectors[args.texts.length], args.top_k ?? DEFAULT_TOP_K) };
  }
  return { model: embedded.model, dimensions: embedded.vectors[0]?.length ?? 0, embeddings: embedded.vectors };
}
