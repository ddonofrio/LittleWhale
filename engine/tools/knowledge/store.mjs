// The knowledge index's storage, on Node's own SQLite (`node:sqlite`): documents in scopes (a node's files, one
// conversation's archived turns), their passages, a full-text index of the passages for search by words (FTS5,
// porter stemming, BM25), and each passage's vector, kept beside it and compared in JavaScript, exactly, for search
// by meaning. It does no chunking, embedding, or ranking of its own beyond what SQLite's BM25 gives; those are
// chunking.mjs, service.mjs, and retrieval.mjs. One store per node, opened by the knowledge index's plugin.
//
// The schema follows Unsloth Studio (AGPL-3.0, commit 2453070) studio/backend/storage/rag_db.py and
// studio/backend/core/rag/store.py: documents by scope, chunks, an FTS5 table tokenized `porter unicode61`, vectors
// tagged with the model that made them, and an exact search below Unsloth Studio's 100,000-row ANN threshold.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT,
  mtime REAL,
  size INTEGER,
  hash TEXT NOT NULL,
  ordinal INTEGER,
  tokens INTEGER NOT NULL DEFAULT 0,
  UNIQUE (scope, key)
);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY,
  document INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  idx INTEGER NOT NULL,
  text TEXT NOT NULL,
  start_line INTEGER,
  end_line INTEGER,
  tokens INTEGER NOT NULL,
  whole_tokens INTEGER NOT NULL,
  model TEXT,
  vector BLOB
);
CREATE INDEX IF NOT EXISTS chunks_scope ON chunks(scope);
CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, tokenize = 'porter unicode61');
`;

/** A path prefix as a LIKE pattern, its wildcards escaped. */
const likePrefix = (prefix) => `${prefix.replace(/[\\%_]/g, (char) => `\\${char}`)}/%`;

/**
 * Open (or create) a store.
 * @param {string} file  the database file, or `:memory:`
 * @returns {ReturnType<typeof createStore>}
 */
export function openStore(file) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  return createStore(db);
}

/**
 * The store's operations over an open database.
 * @param {import("node:sqlite").DatabaseSync} db
 */
function createStore(db) {
  /** Vectors by scope, read once and dropped when the scope changes: `{ model, entries: [{ id, path, vector }] }`. */
  const vectors = new Map();
  const forget = (scope) => vectors.delete(scope);
  const statements = {
    find: db.prepare("SELECT id, hash FROM documents WHERE scope = ? AND key = ?"),
    insertDocument: db.prepare("INSERT INTO documents (scope, key, name, path, mtime, size, hash, ordinal, tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"),
    insertChunk: db.prepare("INSERT INTO chunks (document, scope, idx, text, start_line, end_line, tokens, whole_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"),
    insertText: db.prepare("INSERT INTO chunks_fts (rowid, text) VALUES (?, ?)"),
    chunkIds: db.prepare("SELECT id FROM chunks WHERE document = ?"),
    deleteText: db.prepare("DELETE FROM chunks_fts WHERE rowid = ?"),
    deleteChunks: db.prepare("DELETE FROM chunks WHERE document = ?"),
    deleteDocument: db.prepare("DELETE FROM documents WHERE id = ?"),
    documents: db.prepare("SELECT id, key, name, path, mtime, size, hash, ordinal, tokens FROM documents WHERE scope = ? ORDER BY id"),
    documentChunks: db.prepare("SELECT id, idx, text, start_line, end_line, tokens, whole_tokens FROM chunks WHERE document = ? ORDER BY idx"),
    unembedded: db.prepare("SELECT id, text FROM chunks WHERE scope = ? AND (model IS NULL OR model != ?) ORDER BY id LIMIT ?"),
    setVector: db.prepare("UPDATE chunks SET model = ?, vector = ? WHERE id = ?"),
    scopeOf: db.prepare("SELECT scope FROM chunks WHERE id = ?"),
    vectors: db.prepare("SELECT c.id, c.vector, d.path FROM chunks c JOIN documents d ON d.id = c.document WHERE c.scope = ? AND c.model = ? AND c.vector IS NOT NULL"),
  };

  /** Remove a document, its passages, and their text index entries. */
  function remove(id) {
    for (const { id: chunk } of statements.chunkIds.all(id)) statements.deleteText.run(chunk);
    statements.deleteChunks.run(id);
    statements.deleteDocument.run(id);
  }

  /** Run `work` in one transaction. */
  function transaction(work) {
    db.exec("BEGIN");
    try {
      const out = work();
      db.exec("COMMIT");
      return out;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    /**
     * Put a document and its passages in a scope, replacing the document of the same key when its hash differs.
     * @param {{ scope: string, key: string, name: string, path?: string | null, mtime?: number | null, size?: number | null, hash: string, ordinal?: number | null,
     *   chunks: { text: string, startLine?: number, endLine?: number, tokens: number, wholeTokens: number }[] }} document
     * @returns {{ id: number, changed: boolean }}
     */
    upsert(document) {
      const known = statements.find.get(document.scope, document.key);
      if (known && known.hash === document.hash) return { id: Number(known.id), changed: false };
      return transaction(() => {
        if (known) remove(known.id);
        const tokens = document.chunks.reduce((total, chunk) => total + chunk.wholeTokens, 0);
        const { lastInsertRowid } = statements.insertDocument.run(document.scope, document.key, document.name, document.path ?? null, document.mtime ?? null, document.size ?? null, document.hash, document.ordinal ?? null, tokens);
        const id = Number(lastInsertRowid);
        document.chunks.forEach((chunk, index) => {
          const row = statements.insertChunk.run(id, document.scope, index, chunk.text, chunk.startLine ?? null, chunk.endLine ?? null, chunk.tokens, chunk.wholeTokens);
          statements.insertText.run(row.lastInsertRowid, chunk.text);
        });
        forget(document.scope);
        return { id, changed: true };
      });
    },
    /**
     * Remove the document of a key from a scope.
     * @param {string} scope
     * @param {string} key
     * @returns {boolean}  whether there was one
     */
    remove(scope, key) {
      const known = statements.find.get(scope, key);
      if (!known) return false;
      transaction(() => remove(known.id));
      forget(scope);
      return true;
    },
    /**
     * The documents of a scope, oldest first.
     * @param {string} scope
     * @returns {{ id: number, key: string, name: string, path: string | null, mtime: number | null, size: number | null, hash: string, ordinal: number | null, tokens: number }[]}
     */
    documents(scope) {
      return statements.documents.all(scope).map((row) => ({ ...row, id: Number(row.id) }));
    },
    /**
     * A document's passages in order.
     * @param {number} id
     * @returns {{ id: number, index: number, text: string, startLine: number | null, endLine: number | null, tokens: number, wholeTokens: number }[]}
     */
    documentChunks(id) {
      return statements.documentChunks.all(id).map((row) => ({ id: Number(row.id), index: row.idx, text: row.text, startLine: row.start_line, endLine: row.end_line, tokens: row.tokens, wholeTokens: row.whole_tokens }));
    },
    /**
     * Passages by id, with their document's name, path, and ordinal.
     * @param {number[]} ids
     * @returns {Map<number, { id: number, document: number, index: number, text: string, startLine: number | null, endLine: number | null, name: string, path: string | null, ordinal: number | null }>}
     */
    chunks(ids) {
      const out = new Map();
      const unique = [...new Set(ids)];
      for (let at = 0; at < unique.length; at += 500) {
        const batch = unique.slice(at, at + 500);
        const rows = db.prepare(`SELECT c.id, c.document, c.idx, c.text, c.start_line, c.end_line, d.name, d.path, d.ordinal FROM chunks c JOIN documents d ON d.id = c.document WHERE c.id IN (${batch.map(() => "?").join(",")})`).all(...batch);
        for (const row of rows) out.set(Number(row.id), { id: Number(row.id), document: Number(row.document), index: row.idx, text: row.text, startLine: row.start_line, endLine: row.end_line, name: row.name, path: row.path, ordinal: row.ordinal });
      }
      return out;
    },
    /**
     * Search a scope by words: passages matching a full-text query, best BM25 first, the score's sign flipped so
     * higher is better.
     * @param {string} scope
     * @param {string} expression  a full-text query (retrieval.mjs); empty finds nothing
     * @param {number} k
     * @param {{ pathPrefix?: string | null }} [filter]  only documents under this folder
     * @returns {{ id: number, lexical: number }[]}
     */
    lexical(scope, expression, k, { pathPrefix = null } = {}) {
      if (!expression) return [];
      const where = pathPrefix ? " AND (d.path = ? OR d.path LIKE ? ESCAPE '\\')" : "";
      const sql = `SELECT c.id, bm25(chunks_fts) AS rank FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN documents d ON d.id = c.document WHERE chunks_fts MATCH ? AND c.scope = ?${where} ORDER BY rank, c.id LIMIT ?`;
      const params = [expression, scope, ...(pathPrefix ? [pathPrefix, likePrefix(pathPrefix)] : []), Math.max(1, Math.floor(k))];
      try {
        return db.prepare(sql).all(...params).map((row) => ({ id: Number(row.id), lexical: -row.rank }));
      } catch {
        return [];
      }
    },
    /**
     * The similarity of every passage of a scope that has a vector of `model` to a query vector, best first.
     * @param {string} scope
     * @param {Float32Array} query  normalized
     * @param {string} model
     * @param {{ pathPrefix?: string | null }} [filter]
     * @returns {{ id: number, dense: number }[]}
     */
    dense(scope, query, model, { pathPrefix = null } = {}) {
      let cached = vectors.get(scope);
      if (!cached || cached.model !== model) {
        cached = { model, entries: statements.vectors.all(scope, model).map((row) => ({ id: Number(row.id), path: row.path, vector: new Float32Array(Uint8Array.from(row.vector).buffer) })) };
        vectors.set(scope, cached);
      }
      const inside = (path) => !pathPrefix || path === pathPrefix || (path ?? "").startsWith(`${pathPrefix}/`);
      const out = [];
      for (const entry of cached.entries) {
        if (!inside(entry.path) || entry.vector.length !== query.length) continue;
        let dot = 0;
        for (let index = 0; index < query.length; index += 1) dot += query[index] * entry.vector[index];
        out.push({ id: entry.id, dense: dot });
      }
      return out.sort((a, b) => b.dense - a.dense || a.id - b.id);
    },
    /**
     * Passages of a scope without a vector of `model`, oldest first.
     * @param {string} scope
     * @param {string} model
     * @param {number} limit
     * @returns {{ id: number, text: string }[]}
     */
    unembedded(scope, model, limit) {
      return statements.unembedded.all(scope, model, limit).map((row) => ({ id: Number(row.id), text: row.text }));
    },
    /**
     * Keep each passage's vector, tagged with the model that made it.
     * @param {string} model
     * @param {{ id: number, vector: Float32Array }[]} entries  normalized
     */
    setVectors(model, entries) {
      const scopes = new Set();
      transaction(() => {
        for (const { id, vector } of entries) {
          statements.setVector.run(model, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), id);
          const row = statements.scopeOf.get(id);
          if (row) scopes.add(row.scope);
        }
      });
      for (const scope of scopes) forget(scope);
    },
    /** Close the database. */
    close() {
      vectors.clear();
      db.close();
    },
  };
}
