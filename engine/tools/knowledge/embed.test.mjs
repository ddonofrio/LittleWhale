import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TOP_K, embedProblem, embedResult, MAX_EMBED_INPUTS, rankTexts } from "./embed.mjs";

test("embed takes 1 to 2048 texts, one fewer with a query, and top_k only with a query", () => {
  assert.equal(MAX_EMBED_INPUTS, 2048);
  assert.equal(DEFAULT_TOP_K, 10);
  assert.equal(embedProblem({ texts: ["a"] }), null);
  assert.equal(embedProblem({ texts: [] }), "texts must be a list of at least one text.");
  assert.equal(embedProblem({ texts: [1] }), "Every item of texts must be a string.");
  assert.equal(embedProblem({ texts: Array(2048).fill("a") }), null);
  assert.equal(embedProblem({ texts: Array(2049).fill("a") }), "texts holds 2049 texts; send at most 2048, in several calls if needed.");
  assert.equal(embedProblem({ texts: Array(2048).fill("a"), query: "q" }), "texts holds 2048 texts; send at most 2047 with a query, in several calls if needed.");
  assert.equal(embedProblem({ texts: ["a"], top_k: 2 }), "top_k needs a query: it says how many of the texts ranked against the query to return.");
  assert.equal(embedProblem({ texts: ["a"], query: "q", top_k: 0 }), "top_k must be a whole number of 1 or more.");
});

test("with a query the texts come back ranked by similarity, best first, without vectors", () => {
  const ranked = rankTexts(["east", "north", "north-east"], [[1, 0], [0, 1], [1, 1]], [0, 1], 2);
  assert.deepEqual(ranked.map((match) => match.text), ["north", "north-east"]);
  assert.equal(ranked[0].score, 1);
  const out = embedResult({ texts: ["east", "north"], query: "up" }, { model: "m", vectors: [[1, 0], [0, 1], [0, 1]] });
  assert.deepEqual(out, { model: "m", matches: [{ index: 1, score: 1, text: "north" }, { index: 0, score: 0, text: "east" }] });
});

test("without a query the vectors come back in order with their size", () => {
  assert.deepEqual(embedResult({ texts: ["a", "b"] }, { model: "m", vectors: [[1, 0], [0, 1]] }), { model: "m", dimensions: 2, embeddings: [[1, 0], [0, 1]] });
});
