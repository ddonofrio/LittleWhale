import assert from "node:assert/strict";
import { test } from "node:test";
import { branchName, EMPTY_SLUG, prefixProblem, recordName, slugOf, SLUG_LENGTH } from "./naming.mjs";

test("a slug is the title in lower case, every run of other characters one dash", () => {
  assert.equal(slugOf("Reject an empty workflow name"), "reject-an-empty-workflow-name");
  assert.equal(slugOf("  Fix: the `run` view's   crash!! "), "fix-the-run-view-s-crash");
  assert.equal(slugOf("--upload-pack=x; rm -rf ~"), "upload-pack-x-rm-rf");
});

test("a slug is at most 50 characters and never ends with a dash", () => {
  const slug = slugOf(`${"a".repeat(49)} b c d`);
  assert.equal(slug, "a".repeat(49));
  assert.ok(slugOf("word ".repeat(30)).length <= SLUG_LENGTH);
  assert.doesNotMatch(slugOf("word ".repeat(30)), /-$/);
});

test("a title with no letter or digit gets a slug of its own", () => {
  assert.equal(slugOf("!!! ???"), EMPTY_SLUG);
  assert.equal(slugOf("Ñandú"), "and");
});

test("a branch is the prefix, the number, and the slug", () => {
  assert.equal(branchName("improve/", 12, "Reject an empty workflow name"), "improve/12-reject-an-empty-workflow-name");
  assert.equal(branchName("", 1, "Add tests"), "1-add-tests");
});

test("a record's name is the number on four digits and the slug", () => {
  assert.equal(recordName(7, "Add tests"), "0007-add-tests");
  assert.equal(recordName(12345, "Add tests"), "12345-add-tests");
});

test("a prefix that git could misread or refuse as a branch name's start is named", () => {
  for (const good of ["", "improve/", "lw-", "a/b/", "team.x/"]) assert.equal(prefixProblem(good), null, good);
  for (const bad of ["-x", "/x", "a//b", "a..b", ".x", "a/.x", "x y", "a~b", "a:b", "a\\b", "x.lock/", "@{x"]) assert.match(prefixProblem(bad), /branchPrefix/, bad);
});
