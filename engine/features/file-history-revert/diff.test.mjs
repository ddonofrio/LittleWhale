import assert from "node:assert/strict";
import { test } from "node:test";
import { DIFF_CUT_TEXT, editScript, isBinary, lineCounts, linesOf, MAX_DIFF_CHARS, unifiedDiff } from "./diff.mjs";

/** Apply an edit script to its old lines, to check that it yields the new ones. */
function apply(script) {
  return script.filter((entry) => entry.op !== "-").map((entry) => entry.line);
}

test("lines are split on line ends, and a final line end opens no line", () => {
  assert.deepEqual(linesOf("a\nb\n"), ["a", "b"]);
  assert.deepEqual(linesOf("a\nb"), ["a", "b"]);
  assert.deepEqual(linesOf(""), []);
  assert.deepEqual(linesOf(null), []);
});

test("an edit script keeps every common line and turns the old lines into the new ones", () => {
  const cases = [
    [[], []],
    [["a"], []],
    [[], ["a"]],
    [["a", "b", "c"], ["a", "c"]],
    [["a", "b", "c", "a", "b", "b", "a"], ["c", "b", "a", "b", "a", "c"]],
    [["x", "y"], ["y", "x"]],
  ];
  for (const [a, b] of cases) {
    const script = editScript(a, b);
    assert.deepEqual(apply(script), b);
    assert.deepEqual(script.filter((entry) => entry.op !== "+").map((entry) => entry.line), a);
  }
});

test("an edit script is minimal for a changed line in the middle", () => {
  const script = editScript(["a", "b", "c"], ["a", "B", "c"]);
  assert.deepEqual(script.map((entry) => entry.op).join(""), " -+ ");
});

test("line counts give the lines added and removed, and none for binary content", () => {
  assert.deepEqual(lineCounts("a\nb\n", "a\nc\nd\n"), { added: 2, removed: 1 });
  assert.deepEqual(lineCounts(null, "one\ntwo\n"), { added: 2, removed: 0 });
  assert.deepEqual(lineCounts("one\n", null), { added: 0, removed: 1 });
  assert.equal(lineCounts("a\u0000b", "c"), null);
  assert.equal(isBinary("plain"), false);
});

test("a unified diff has headers and a hunk with three lines of context", () => {
  const before = "1\n2\n3\n4\n5\n6\n7\n8\n";
  const after = "1\n2\n3\n4\nfive\n6\n7\n8\n";
  assert.equal(unifiedDiff("src/a.txt", before, after), "--- a/src/a.txt\n+++ b/src/a.txt\n@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+five\n 6\n 7\n 8\n");
});

test("a created file is diffed from /dev/null, a deleted one to it", () => {
  assert.equal(unifiedDiff("b.txt", null, "new\n"), "--- /dev/null\n+++ b/b.txt\n@@ -0,0 +1,1 @@\n+new\n");
  assert.equal(unifiedDiff("b.txt", "old\n", null), "--- a/b.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-old\n");
});

test("changes far apart make two hunks", () => {
  const before = Array.from({ length: 20 }, (_, i) => String(i)).join("\n");
  const after = before.replace(/^1$/m, "one").replace(/^18$/m, "eighteen");
  const diff = unifiedDiff("n.txt", before, after);
  assert.equal(diff.match(/^@@/gm).length, 2);
});

test("an unchanged file has an empty diff, and binary content none", () => {
  assert.equal(unifiedDiff("a", "same\n", "same\n"), "");
  assert.equal(unifiedDiff("a", "x\u0000", "y"), null);
});

test("a diff longer than the cap is cut with a line saying so", () => {
  const big = Array.from({ length: 30_000 }, (_, i) => `line ${i} ${"x".repeat(10)}`).join("\n");
  const diff = unifiedDiff("big.txt", null, big);
  assert.ok(diff.length <= MAX_DIFF_CHARS + DIFF_CUT_TEXT.length + 2);
  assert.ok(diff.endsWith(`${DIFF_CUT_TEXT}\n`));
});
