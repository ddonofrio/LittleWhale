import assert from "node:assert/strict";
import { test } from "node:test";
import { conversationMatchQueries, cosine, filterMinScore, focusedRanking, fuse, isIdentifier, matchQuery, normalize, RRF_K, TOP_K_DENSE, TOP_K_HYBRID, TOP_K_LEXICAL } from "./retrieval.mjs";

test("a user's text becomes quoted words joined with OR, so it cannot use the full-text syntax", () => {
  assert.equal(matchQuery('Where is "NEAR(a b)" -- OR x*?'), '"where" OR "is" OR "near" OR "a" OR "b" OR "or" OR "x"');
  assert.equal(matchQuery("?!"), "");
});

test("the caps are Unsloth Studio's: 30 by words, 30 by meaning, 10 fused, k 60", () => {
  assert.deepEqual([TOP_K_LEXICAL, TOP_K_DENSE, TOP_K_HYBRID, RRF_K], [30, 30, 10, 60]);
});

test("an identifier holds an underscore, a digit with a letter, a long number, or capitals the rest of the query lacks", () => {
  const raw = new Set(["What", "is", "ZQX", "about"]);
  assert.equal(isIdentifier("snake_case", raw), true);
  assert.equal(isIdentifier("v2", raw), true);
  assert.equal(isIdentifier("2", raw), false);
  assert.equal(isIdentifier("2024", raw), true);
  assert.equal(isIdentifier("zqx", raw), true);
  assert.equal(isIdentifier("about", raw), false);
});

test("a conversation search looks for the identifiers first, then the content words", () => {
  assert.deepEqual(conversationMatchQueries("What did we decide about ZEPHYR-42?"), ['"zephyr"', '"decide" OR "zephyr" OR "42"']);
  assert.deepEqual(conversationMatchQueries("what about the colour"), ['"colour"']);
  assert.deepEqual(conversationMatchQueries('what does "it" mean'), ['"it" OR "mean"']);
  assert.deepEqual(conversationMatchQueries("WHAT ABOUT THE PLAN"), ['"plan"']);
  assert.deepEqual(conversationMatchQueries("..."), []);
});

test("the focused ranking puts loose hits that match an identifier first, then strict ones, then the rest", () => {
  const ids = (hits) => hits.map((hit) => hit.id);
  assert.deepEqual(ids(focusedRanking([{ id: 1 }, { id: 2 }], [{ id: 3 }, { id: 2 }, { id: 4 }])), [2, 1, 3, 4]);
});

test("similarity is the cosine of two vectors, and a normalized vector has length one", () => {
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.ok(Math.abs(cosine([1, 1], [2, 2]) - 1) < 1e-9);
  assert.equal(cosine([1], [1, 2]), 0);
  const unit = normalize([3, 4]);
  assert.ok(Math.abs(unit[0] - 0.6) < 1e-6 && Math.abs(unit[1] - 0.8) < 1e-6);
  assert.deepEqual([...normalize([0, 0])], [0, 0]);
});

test("rankings fuse by reciprocal rank, keeping each hit's scores, and the floor gates only hits with a similarity", () => {
  const fused = fuse([[{ id: 1, lexical: 5 }, { id: 2, lexical: 3 }], [{ id: 2, dense: 0.9 }, { id: 3, dense: 0.5 }]]);
  assert.deepEqual(fused.map((hit) => hit.id), [2, 1, 3]);
  assert.ok(Math.abs(fused[0].score - (1 / 62 + 1 / 61)) < 1e-12);
  assert.deepEqual(fused[0], { id: 2, score: fused[0].score, lexical: 3, dense: 0.9 });
  assert.deepEqual(fuse([[{ id: 1, lexical: 5 }], [{ id: 3, dense: 0.5 }]], { minDense: 0.7 }).map((hit) => hit.id), [1]);
  assert.deepEqual(filterMinScore([{ dense: 0.69 }, { dense: 0.7 }, { dense: null }], 0.7), [{ dense: 0.7 }, { dense: null }]);
  assert.equal(fuse([Array.from({ length: 20 }, (_, id) => ({ id }))]).length, 10);
});
