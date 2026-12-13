// The name a prompt shows in its window: its own, or its file's (web/prompt-library.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { withName } from "../prompt-library.mjs";

const trail = [{ path: "littlewhale", label: "LittleWhale" }, { path: "littlewhale/daily-review.md", label: "Daily Review" }];

test("a prompt shows its own name, or its file's when the name is missing or empty", () => {
  assert.equal(withName({ name: "Review of the Day", trail }).name, "Review of the Day");
  assert.equal(withName({ trail }).name, "Daily Review");
  // A front matter line `name:` with nothing after it gives an empty name, which the list already shows as the file's.
  assert.equal(withName({ name: "", trail }).name, "Daily Review");
  assert.equal(withName({ name: "", kind: "tool", text: "Body.", trail }).text, "Body.");
  assert.equal(withName(null), null);
});
