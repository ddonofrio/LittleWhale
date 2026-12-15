import assert from "node:assert/strict";
import { test } from "node:test";
import { foundNothing, listingArgs, noFileText } from "./search.mjs";

test("the listing asks ripgrep for the files a grep call would search, with its filter and its path", () => {
  assert.deepEqual(listingArgs({ pattern: "x" }), ["--files"]);
  assert.deepEqual(listingArgs({ pattern: "x", include: "*.{html,js}" }), ["--files", "--glob=*.{html,js}"]);
  assert.deepEqual(listingArgs({ pattern: "x", include: "*.ts", path: "src" }), ["--files", "--glob=*.ts", "--", "src"]);
  assert.deepEqual(listingArgs({ pattern: "x", include: "", path: "-odd" }), ["--files", "--", "-odd"]);
});

test("a grep that found no match or failed its search found nothing; matches and other failures do not", () => {
  assert.equal(foundNothing({ isError: false, value: { matches: [] } }), true);
  assert.equal(foundNothing({ isError: true, error: { message: "grep search failed (exit 2)", info: { name: "SearchError", code: "SEARCH_FAILED" } } }), true);
  assert.equal(foundNothing({ isError: false, value: { matches: [{ path: "a", lineNumber: 1, line: "x" }] } }), false);
  assert.equal(foundNothing({ isError: true, error: { message: "pattern rejected", info: { name: "SearchError", code: "SEARCH_INVALID_PATTERN" } } }), false);
  assert.equal(foundNothing({ isError: true, error: { message: "aborted", info: { name: "SearchError", code: "SEARCH_ABORTED" } } }), false);
  assert.equal(foundNothing({ isError: true, error: { message: "bad args" } }), false);
});

test("the answer names the filter as the agent wrote it, and the path when one was given", () => {
  assert.equal(noFileText({ pattern: "3d", include: "*.{html,js,ts}" }), 'No file in the folder matches the filter "*.{html,js,ts}", so nothing was searched (hidden and git-ignored files are skipped).');
  assert.equal(noFileText({ pattern: "3d", include: "*.ts", path: "src" }), 'No file in src matches the filter "*.ts", so nothing was searched (hidden and git-ignored files are skipped).');
  assert.equal(noFileText({ pattern: "3d" }), "There is no file to search in the folder (hidden and git-ignored files are skipped).");
  assert.equal(noFileText({ pattern: "3d", include: "", path: "empty" }), "There is no file to search in empty (hidden and git-ignored files are skipped).");
});
