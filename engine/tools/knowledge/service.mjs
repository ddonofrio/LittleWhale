// The knowledge index, as a Cordis plugin at the root: it provides `littlewhaleKnowledge`, which the knowledge tools,
// the conversation-archive feature, and the knowledge-injection feature share. It keeps one store per node
// (store.mjs, in the node's folder), indexes the environment's files (files.mjs, read again when they change),
// indexes documents a feature gives it (an agent's archived turns), embeds passages through the definition's
// `embeddings` service when there is one (`littlewhaleServices`), and searches a scope by words and by meaning,
// fused (retrieval.mjs). Index work runs one job at a time. Without an embeddings service it searches by words only.
//
// The embedding client follows Unsloth Studio (AGPL-3.0, commit 2453070) studio/backend/core/rag/embed_connection.py:
// batches of 32, three attempts on 408, 429, and 5xx answers, 120 seconds a request, vectors normalized; and
// conversation_archive.py's 256 passages embedded per indexing job.
import { createHash } from "node:crypto";
import { chunkText } from "./chunking.mjs";
import { readText, scanFolder } from "./files.mjs";
import { fuse, matchQuery, normalize, TOP_K_DENSE, TOP_K_HYBRID, TOP_K_LEXICAL } from "./retrieval.mjs";
import { openStore } from "./store.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-knowledge";

/** The services of the node (runtime/services.mjs). */
export const inject = ["littlewhaleServices"];

/** The scope of the environment's files. */
export const FILES_SCOPE = "files";

/** Texts one embeddings request carries (Unsloth Studio `_MAX_BATCH`). */
export const EMBED_BATCH = 32;

/** Tries of one embeddings request, and the answers worth another (Unsloth Studio `_ATTEMPTS`, `_RETRY_STATUSES`). */
export const EMBED_ATTEMPTS = 3;
export const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

/** Longest wait for one embeddings request (Unsloth Studio `_TIMEOUT`). */
export const EMBED_TIMEOUT_MS = 120_000;

/** Passages embedded by one indexing job; the rest wait for the next (Unsloth Studio `RAG_ARCHIVE_EMBED_MAX_CHUNKS`). */
export const EMBED_MAX_CHUNKS = 256;

/**
 * The vectors of an embeddings answer in the order of its inputs, or an error sentence.
 * @param {any} json  an OpenAI embeddings answer: `{ data: [{ index, embedding }] }`
 * @param {number} count  how many texts were sent
 * @returns {{ vectors: number[][] } | { error: string }}
 */
export function vectorsOf(json, count) {
  const data = Array.isArray(json?.data) ? [...json.data] : null;
  if (!data || data.some((item) => !Array.isArray(item?.embedding))) return { error: "The embeddings service answered without vectors." };
  if (data.length !== count) return { error: `The embeddings service returned ${data.length} vectors for ${count} texts.` };
  data.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return { vectors: data.map((item) => item.embedding.map(Number)) };
}

/** The hash a document is compared by. */
const hashOf = (text) => createHash("sha256").update(text).digest("hex");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, database: string, dense: boolean }} config
 */
export function apply(ctx, config) {
  const store = openStore(config.database);
  ctx.effect(() => () => store.close(), "littlewhale-knowledge.store");
  const services = ctx.littlewhaleServices;
  const route = config.dense ? services.get("embeddings") : null;
  /** The identity vectors are tagged with: the service's provider and model. */
  const identity = route ? `${route.providerId}/${route.modelId}` : null;
  let queue = Promise.resolve();
  /** Run index work one job at a time. */
  const serial = (work) => {
    const run = queue.then(work, work);
    queue = run.catch(() => {});
    return run;
  };
  const warn = (message) => process.stderr.write(`littlewhale-knowledge: ${message}\n`);

  /**
   * Embed texts with the embeddings service, in batches, retrying what is worth retrying.
   * @param {string[]} texts
   * @param {{ signal?: AbortSignal, model?: string, session?: string }} [options]  `model`: another model of the service's provider
   * @returns {Promise<{ model: string, vectors: number[][] }>}
   */
  async function embed(texts, { signal, model, session } = {}) {
    if (!route) throw new Error("This harness has no embeddings service. Name a model for it in the definition's services.embeddings.");
    const vectors = [];
    for (let at = 0; at < texts.length; at += EMBED_BATCH) {
      const batch = texts.slice(at, at + EMBED_BATCH);
      const body = { input: batch, ...(model ? { model } : {}), ...(Number.isInteger(route.settings?.dimensions) ? { dimensions: route.settings.dimensions } : {}) };
      let answer;
      for (let attempt = 1; ; attempt += 1) {
        const timeout = AbortSignal.timeout(EMBED_TIMEOUT_MS);
        answer = await services.request("embeddings", { path: "/embeddings", body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, session });
        if (answer.ok || !RETRY_STATUSES.has(answer.status) || attempt >= EMBED_ATTEMPTS) break;
      }
      if (!answer.ok) throw new Error(services.errorText("embeddings", answer));
      const parsed = vectorsOf(answer.json, batch.length);
      if (parsed.error) throw new Error(parsed.error);
      vectors.push(...parsed.vectors);
    }
    return { model: model ?? route.modelId, vectors };
  }

  /** Embed a scope's passages that have no vector of the service's model yet, up to the job's cap. */
  async function embedPending(scope, signal) {
    if (!identity) return 0;
    const pending = store.unembedded(scope, identity, EMBED_MAX_CHUNKS);
    if (!pending.length) return 0;
    try {
      const { vectors } = await embed(pending.map((item) => item.text), { signal });
      store.setVectors(identity, pending.map((item, index) => ({ id: item.id, vector: normalize(vectors[index]) })));
      return pending.length;
    } catch (error) {
      // Passages without a vector are still found by words; the next job tries again.
      if (!signal?.aborted) warn(`could not embed ${pending.length} passages of ${scope}: ${error?.message ?? error}`);
      return 0;
    }
  }

  /**
   * Bring the index of the environment's files up to date: new and changed files read again, removed ones dropped.
   * @param {{ signal?: AbortSignal }} [options]
   * @returns {Promise<{ indexed: number, removed: number }>}
   */
  function syncFiles({ signal } = {}) {
    return serial(async () => {
      const files = await scanFolder(config.folder);
      const known = new Map(store.documents(FILES_SCOPE).map((document) => [document.key, document]));
      let indexed = 0;
      let removed = 0;
      for (const file of files) {
        const document = known.get(file.path);
        known.delete(file.path);
        if (document && document.mtime === file.mtime && document.size === file.size) continue;
        const text = await readText(config.folder, file.path);
        if (text === null) {
          if (document) removed += Number(store.remove(FILES_SCOPE, file.path));
          continue;
        }
        const out = store.upsert({ scope: FILES_SCOPE, key: file.path, name: file.path, path: file.path, mtime: file.mtime, size: file.size, hash: hashOf(text), chunks: chunkText(text) });
        if (out.changed) indexed += 1;
      }
      for (const key of known.keys()) removed += Number(store.remove(FILES_SCOPE, key));
      await embedPending(FILES_SCOPE, signal);
      return { indexed, removed };
    });
  }

  /**
   * Put documents in a scope, each cut into passages; a document whose key holds the same text is left as it is.
   * @param {string} scope
   * @param {{ key: string, name: string, text: string, ordinal?: number | null }[]} documents
   * @param {{ signal?: AbortSignal }} [options]
   * @returns {Promise<number>}  how many documents changed
   */
  function index(scope, documents, { signal } = {}) {
    return serial(async () => {
      let changed = 0;
      for (const document of documents) {
        const out = store.upsert({ scope, key: document.key, name: document.name, path: null, hash: hashOf(document.text), ordinal: document.ordinal ?? null, chunks: chunkText(document.text) });
        if (out.changed) changed += 1;
      }
      await embedPending(scope, signal);
      return changed;
    });
  }

  /** The normalized vector of a query, or null without an embeddings service or when embedding fails. */
  async function queryVector(query, signal) {
    if (!identity) return null;
    try {
      const { vectors } = await embed([query], { signal });
      return normalize(vectors[0]);
    } catch (error) {
      if (!signal?.aborted) warn(`could not embed a query, so it searches by words only: ${error?.message ?? error}`);
      return null;
    }
  }

  /**
   * Search a scope by words and, with an embeddings service, by meaning: the two rankings fused, each hit with its
   * passage, its document, and its exact similarity when its passage has a vector.
   * @param {string} scope
   * @param {string} query
   * @param {{ topK?: number, pathPrefix?: string | null, minDense?: number, signal?: AbortSignal, lexicalExpression?: string }} [options]
   * @returns {Promise<{ id: number, score: number, lexical: number | null, dense: number | null, text: string, name: string, path: string | null, ordinal: number | null, startLine: number | null, endLine: number | null, document: number, index: number }[]>}
   */
  async function search(scope, query, { topK = TOP_K_HYBRID, pathPrefix = null, minDense = 0, signal, lexicalExpression } = {}) {
    // Each ranking returns at least as many passages as asked for, so a large top_k is not cut by a leg's own cap.
    const lexical = store.lexical(scope, lexicalExpression ?? matchQuery(query), Math.max(TOP_K_LEXICAL, topK), { pathPrefix });
    const vector = await queryVector(query, signal);
    const scored = vector ? store.dense(scope, vector, identity, { pathPrefix }) : [];
    const similarity = new Map(scored.map((hit) => [hit.id, hit.dense]));
    const fused = fuse([lexical, scored.slice(0, Math.max(TOP_K_DENSE, topK))], { topK: Number.MAX_SAFE_INTEGER }).map((hit) => ({ ...hit, dense: similarity.get(hit.id) ?? hit.dense }));
    const kept = (minDense > 0 ? fused.filter((hit) => hit.dense === null || hit.dense >= minDense) : fused).slice(0, Math.max(0, topK));
    const rows = store.chunks(kept.map((hit) => hit.id));
    return kept.filter((hit) => rows.has(hit.id)).map((hit) => ({ ...rows.get(hit.id), ...hit }));
  }

  ctx.provide("littlewhaleKnowledge", {
    /** The environment's folder. */
    folder: config.folder,
    /** Whether searches go by meaning too: the harness names an embeddings service. */
    dense: Boolean(identity),
    /** The identity vectors are tagged with, or null. */
    identity,
    embed,
    syncFiles,
    index,
    search,
    /** Passages of a scope by words alone, best first (store.mjs `lexical`). */
    lexical: (scope, expression, k, filter) => store.lexical(scope, expression, k, filter),
    /** Passages by id with their documents (store.mjs `chunks`). */
    chunks: (ids) => store.chunks(ids),
    /** The documents of a scope. */
    documents: (scope) => store.documents(scope),
    /** A document's passages in order. */
    documentChunks: (id) => store.documentChunks(id),
    /** Remove a document of a scope. */
    remove: (scope, key) => serial(async () => store.remove(scope, key)),
  });
}
