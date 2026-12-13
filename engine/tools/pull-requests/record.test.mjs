import assert from "node:assert/strict";
import { test } from "node:test";
import { DIFF_CUT_LINE, fileLine, MAX_DIFF_BYTES, parseRecord, recordText, storedDiff, withState } from "./record.mjs";

const RECORD = {
  number: 12,
  title: "Reject an empty workflow name",
  state: "open",
  branch: "improve/12-reject-an-empty-workflow-name",
  base: "main",
  baseCommit: "a".repeat(40),
  commit: "b".repeat(40),
  repository: "/work/LittleWhale",
  author: "LittleWhale <agent@littlewhale.invalid>",
  createdAt: "2026-12-13T10:00:00.000Z",
  updatedAt: "2026-12-13T10:00:00.000Z",
  files: [
    { path: "web/public/workflow.js", additions: 3, deletions: 1 },
    { path: "docs/a (b).md", additions: 0, deletions: 2 },
    { path: "logo.png", additions: null, deletions: null },
  ],
  body: "The name could be empty.\n\n## Files\n\nNot a real section.\n# Not a title",
};

test("a record is front matter, the title, the description, and its files", () => {
  const text = recordText(RECORD);
  assert.ok(text.startsWith('---\nnumber: 12\ntitle: "Reject an empty workflow name"\nstate: "open"\n'), text);
  assert.match(text, /\nfiles: \["web\/public\/workflow\.js","docs\/a \(b\)\.md","logo\.png"\]\nadditions: 3\ndeletions: 3\n---\n\n# Reject an empty workflow name\n\nThe name could be empty\./);
  assert.ok(text.endsWith("\n## Files\n\n- web/public/workflow.js (+3 −1)\n- docs/a (b).md (+0 −2)\n- logo.png (binary)\n"), text);
});

test("a record reads back as it was written, a description that holds a Files heading included", () => {
  assert.deepEqual(parseRecord(recordText(RECORD)), { ...RECORD, additions: 3, deletions: 3 });
});

test("a record's state and update time are rewritten, nothing else", () => {
  const text = recordText(RECORD);
  const merged = withState(text, "merged", "2026-12-14T09:00:00.000Z");
  assert.deepEqual(parseRecord(merged), { ...RECORD, additions: 3, deletions: 3, state: "merged", updatedAt: "2026-12-14T09:00:00.000Z" });
  assert.equal(merged.replace('state: "merged"', 'state: "open"').replace("2026-12-14T09:00:00.000Z", "2026-12-13T10:00:00.000Z"), text);
});

test("a text that is not a record reads as null", () => {
  assert.equal(parseRecord("# Notes\n"), null);
  assert.equal(parseRecord("---\nnumber: x\n---\n"), null);
});

test("a file's line says what it adds and removes", () => {
  assert.equal(fileLine({ path: "a.js", additions: 1, deletions: 0 }), "a.js (+1 −0)");
  assert.equal(fileLine({ path: "a.png", additions: null, deletions: null }), "a.png (binary)");
});

test("a diff past the limit is kept to it, at a line end, with a last line saying so", () => {
  assert.equal(storedDiff("diff --git a b\n+x\n"), "diff --git a b\n+x\n");
  const long = "+line\n".repeat(Math.ceil(MAX_DIFF_BYTES / 6) + 10);
  const kept = storedDiff(long);
  assert.ok(Buffer.byteLength(kept) <= MAX_DIFF_BYTES + DIFF_CUT_LINE.length + 1);
  assert.ok(kept.endsWith(`+line\n${DIFF_CUT_LINE}\n`));
});

test("a record missing a field the results show reads as null, so a damaged one is skipped", () => {
  const text = recordText(RECORD);
  for (const field of ["branch", "base", "baseCommit", "commit", "author", "createdAt", "updatedAt", "repository"]) {
    assert.equal(parseRecord(text.replace(new RegExp(`^${field}: .*\\n`, "m"), "")), null, field);
  }
  assert.equal(parseRecord(text.replace(/^createdAt: .*$/m, "createdAt: 5")), null);
});
