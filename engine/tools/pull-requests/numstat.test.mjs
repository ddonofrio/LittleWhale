import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNumstat, totals } from "./numstat.mjs";

test("numstat -z gives each file with the lines added and removed", () => {
  const out = "3\t1\tweb/a.js\x002\t0\tdocs/b c.md\x00";
  assert.deepEqual(parseNumstat(out), [
    { path: "web/a.js", additions: 3, deletions: 1 },
    { path: "docs/b c.md", additions: 2, deletions: 0 },
  ]);
});

test("a binary file has no line counts", () => {
  assert.deepEqual(parseNumstat("-\t-\timg.png\x00"), [{ path: "img.png", additions: null, deletions: null }]);
});

test("a rename names the new path, and a leading newline from an empty format is skipped", () => {
  assert.deepEqual(parseNumstat("\n0\t0\t\x00old.txt\x00new.txt\x001\t1\tx\ty.txt\x00"), [
    { path: "new.txt", additions: 0, deletions: 0 },
    { path: "x\ty.txt", additions: 1, deletions: 1 },
  ]);
});

test("nothing gives no files, and the totals count binary files as no lines", () => {
  assert.deepEqual(parseNumstat(""), []);
  assert.deepEqual(totals([{ additions: 3, deletions: 1 }, { additions: null, deletions: null }, { additions: 2, deletions: 4 }]), { additions: 5, deletions: 5 });
});
