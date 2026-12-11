import assert from "node:assert/strict";
import { test } from "node:test";
import { normalize } from "./retrieval.mjs";
import { openStore } from "./store.mjs";

const chunk = (text, extra = {}) => ({ text, tokens: Math.ceil(text.length / 4), wholeTokens: Math.ceil(text.length / 4), ...extra });

function filled(t) {
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.upsert({ scope: "files", key: "docs/a.md", name: "docs/a.md", path: "docs/a.md", hash: "1", chunks: [chunk("The whale sings at dawn.", { startLine: 1, endLine: 1 }), chunk("Running quickly through the reef.", { startLine: 2, endLine: 3 })] });
  store.upsert({ scope: "files", key: "src/b.js", name: "src/b.js", path: "src/b.js", hash: "2", chunks: [chunk("function sing() { return 'whale'; }")] });
  store.upsert({ scope: "conversation:s1", key: "t1", name: "earlier turn (user)", hash: "3", ordinal: 1, chunks: [chunk("user: the whale is blue")] });
  return store;
}

test("a search by words finds passages of one scope, stemmed, best first, and can keep to a folder", (t) => {
  const store = filled(t);
  const hits = store.lexical("files", '"whale"', 10);
  assert.equal(hits.length, 2);
  assert.ok(hits.every((hit) => hit.lexical > 0));
  const run = store.chunks(store.lexical("files", '"run"', 10).map((hit) => hit.id));
  assert.deepEqual([...run.values()].map((row) => row.text), ["Running quickly through the reef."]);
  assert.deepEqual(store.lexical("files", '"whale"', 10, { pathPrefix: "src" }).length, 1);
  assert.equal(store.lexical("files", "", 10).length, 0);
  assert.equal(store.lexical("files", '"NEAR(', 10).length, 0, "a malformed query finds nothing instead of throwing");
});

test("a document of the same key and hash is kept; another hash replaces it and its passages", (t) => {
  const store = filled(t);
  assert.equal(store.upsert({ scope: "files", key: "src/b.js", name: "src/b.js", path: "src/b.js", hash: "2", chunks: [] }).changed, false);
  assert.equal(store.upsert({ scope: "files", key: "src/b.js", name: "src/b.js", path: "src/b.js", hash: "9", chunks: [chunk("const dolphin = 1;")] }).changed, true);
  assert.equal(store.lexical("files", '"sing"', 10).length, 1, "the old passage of b.js is gone from the text index");
  assert.equal(store.lexical("files", '"dolphin"', 10).length, 1);
  assert.equal(store.remove("files", "src/b.js"), true);
  assert.equal(store.remove("files", "src/b.js"), false);
  assert.deepEqual(store.documents("files").map((document) => document.key), ["docs/a.md"]);
});

test("a search by meaning compares every vector of the model exactly, and passages without one are listed to embed", (t) => {
  const store = filled(t);
  const [first, second] = store.documentChunks(store.documents("files")[0].id);
  assert.deepEqual(store.unembedded("files", "m", 10).map((row) => row.id).length, 3);
  store.setVectors("m", [{ id: first.id, vector: normalize([1, 0]) }, { id: second.id, vector: normalize([1, 1]) }]);
  const hits = store.dense("files", normalize([1, 0]), "m");
  assert.deepEqual(hits.map((hit) => hit.id), [first.id, second.id]);
  assert.ok(Math.abs(hits[1].dense - Math.SQRT1_2) < 1e-6);
  assert.deepEqual(store.dense("files", normalize([1, 0]), "other"), [], "vectors of another model are not compared");
  assert.equal(store.unembedded("files", "m", 10).length, 1);
  assert.deepEqual(store.dense("files", normalize([1, 0]), "m", { pathPrefix: "src" }), []);
});

test("passages come back with their document's name, path, ordinal, and line range", (t) => {
  const store = filled(t);
  const [hit] = store.lexical("conversation:s1", '"blue"', 5);
  const row = store.chunks([hit.id]).get(hit.id);
  assert.equal(row.name, "earlier turn (user)");
  assert.equal(row.ordinal, 1);
  const [a] = store.lexical("files", '"dawn"', 5);
  assert.deepEqual([store.chunks([a.id]).get(a.id)].map((item) => [item.path, item.startLine, item.endLine]), [["docs/a.md", 1, 1]]);
});
