import assert from "node:assert/strict";
import { test } from "node:test";
import { changedFiles } from "./status.mjs";

test("status -z counts each changed, added, deleted, and untracked file once", () => {
  assert.equal(changedFiles(""), 0);
  assert.equal(changedFiles(" M a.js\0?? new.txt\0D  gone.md\0"), 3);
});

test("a rename's or a copy's second path is not counted again", () => {
  assert.equal(changedFiles("R  new.js\0old.js\0C  copy.js\0orig.js\0 M x\0"), 3);
});
