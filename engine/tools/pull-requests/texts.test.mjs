import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTENT_NOTICE, createdText, DESCRIPTION_LENGTH, DIFF_LENGTH, listText, LIST_DESCRIPTION_LENGTH, LIST_FILES, noBaseText, NOT_A_REPOSITORY_TEXT, notFoundText,
  nothingToPublishText, readText, startText, upstreamUnavailableText, deliveryFailedText, alreadyPublishedText, NO_COMMIT_TEXT, unstashableText,
  upstreamNoBaseText, invalidOptionText, NOT_RESERVED_TEXT, NODE_CLOSED_TEXT, recordExistsText, unknownRequestText, branchExistsReason, fetchExitReason,
  gitFailedText, GIT_FAILED_LINES, openText, openBelowLimitText, openAtLimitText, openLine, tooManyOpenText,
} from "./texts.mjs";

const ITEM = {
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
  updatedAt: "2026-12-13T11:00:00.000Z",
  files: [
    { path: "web/public/workflow.js", additions: 3, deletions: 1 },
    { path: "web/tests/workflow.test.mjs", additions: 10, deletions: 0 },
    { path: "docs/workflows.md", additions: 1, deletions: 1 },
  ],
  body: "The form accepted\nan empty name.",
  path: "/home/pull-requests/LittleWhale/0012-reject-an-empty-workflow-name.md",
};

test("start's result names the commit, what was stashed, and the open pull requests", () => {
  assert.equal(
    startText({ repository: "LittleWhale", commit: "1234567890", subject: "Add a test", base: "main", stash: null, open: 2 }),
    "Ready for a new change in LittleWhale.\nCommit: 1234567 Add a test (branch main)\nStashed: nothing\nOpen pull requests: 2",
  );
  assert.equal(
    startText({ repository: "LittleWhale", commit: "1234567890", subject: "Add a test", base: "main", stash: { files: 3, message: "littlewhale: before a new change (2026-12-13T10:00:00.000Z)" }, open: 0 }),
    'Ready for a new change in LittleWhale.\nCommit: 1234567 Add a test (branch main)\nStashed: 3 file(s), as "littlewhale: before a new change (2026-12-13T10:00:00.000Z)"\nOpen pull requests: 0',
  );
});

test("start's last line counts the open pull requests, against the limit when there is one", () => {
  assert.equal(openText(2), "Open pull requests: 2");
  assert.equal(openBelowLimitText(2, 3), "Open pull requests: 2 of at most 3");
  assert.equal(openAtLimitText(3, 3), "Open pull requests: 3 of at most 3. No more can be published until one is merged or closed: do not start a change now.");
  assert.equal(openLine(2, null), openText(2));
  assert.equal(openLine(0, 1), openBelowLimitText(0, 1));
  assert.equal(openLine(1, 1), openAtLimitText(1, 1));
  assert.equal(openLine(5, 3), openAtLimitText(5, 3));
  assert.equal(
    startText({ repository: "LittleWhale", commit: "1234567890", subject: "Add a test", base: "main", stash: null, open: 3, maxOpen: 3 }),
    "Ready for a new change in LittleWhale.\nCommit: 1234567 Add a test (branch main)\nStashed: nothing\nOpen pull requests: 3 of at most 3. No more can be published until one is merged or closed: do not start a change now.",
  );
});

test("a create past the limit says how many are open, that nothing was published, and when to try again", () => {
  assert.equal(
    tooManyOpenText(3, 3),
    "3 pull requests are open, and at most 3 may wait for review. Nothing was published, and the change is still in the working folder. Try again once one is merged or closed.",
  );
});

test("a list with nothing to show says none, without the notice", () => {
  assert.equal(listText({ repository: "LittleWhale", state: "open", items: [] }), "Open pull requests of LittleWhale: none");
  assert.equal(listText({ repository: "LittleWhale", state: "all", items: [] }), "Pull requests of LittleWhale: none");
});

test("a list gives each pull request's number, title, branch, day, files, and description's start, under the notice", () => {
  assert.equal(
    listText({ repository: "LittleWhale", state: "open", items: [ITEM] }),
    [
      CONTENT_NOTICE,
      "",
      "Open pull requests of LittleWhale: 1",
      "",
      "#12 Reject an empty workflow name",
      "  branch improve/12-reject-an-empty-workflow-name into main, created 2026-12-13",
      "  Files (3): web/public/workflow.js, web/tests/workflow.test.mjs, docs/workflows.md",
      "  Description: The form accepted an empty name.",
    ].join("\n"),
  );
});

test("a list of every state names each one's state, cuts long descriptions, and names at most 15 files", () => {
  const files = Array.from({ length: LIST_FILES + 2 }, (_, index) => ({ path: `f${index}.js`, additions: 1, deletions: 0 }));
  const text = listText({ repository: "R", state: "all", items: [{ ...ITEM, state: "merged", files, body: "x".repeat(LIST_DESCRIPTION_LENGTH + 5) }] });
  assert.match(text, /\nPull requests of R: 1\n\n#12 Reject an empty workflow name \(merged\)\n/);
  assert.match(text, /\n {2}Files \(17\): f0\.js, .*, f14\.js, and 2 more\n/);
  assert.ok(text.endsWith(`  Description: ${"x".repeat(LIST_DESCRIPTION_LENGTH)}…`));
});

test("a read gives the record's fields, the description, the files, and the diff, under the notice", () => {
  const text = readText({ item: ITEM, diff: "diff --git a/x b/x\n+y\n" });
  assert.equal(
    text,
    [
      CONTENT_NOTICE,
      "",
      "Pull request #12: Reject an empty workflow name",
      "State: open",
      "Branch: improve/12-reject-an-empty-workflow-name into main",
      `Base commit: ${"a".repeat(40)}`,
      `Commit: ${"b".repeat(40)}`,
      "Author: LittleWhale <agent@littlewhale.invalid>",
      "Created: 2026-12-13T10:00:00.000Z",
      "Updated: 2026-12-13T11:00:00.000Z",
      "Record: /home/pull-requests/LittleWhale/0012-reject-an-empty-workflow-name.md",
      "",
      "Description:",
      "The form accepted\nan empty name.",
      "",
      "Files:",
      "- web/public/workflow.js (+3 −1)",
      "- web/tests/workflow.test.mjs (+10 −0)",
      "- docs/workflows.md (+1 −1)",
      "",
      "Diff:",
      "diff --git a/x b/x\n+y",
    ].join("\n"),
  );
});

test("a read cuts a long description and a long diff at a line end, saying how much was left out", () => {
  const diff = "+0123456789\n".repeat(Math.ceil(DIFF_LENGTH / 12) + 100);
  const text = readText({ item: { ...ITEM, body: "d".repeat(DESCRIPTION_LENGTH + 7) }, diff });
  assert.match(text, new RegExp(`\nDescription:\nd{${DESCRIPTION_LENGTH}}\n\\[7 more characters of the description were left out\\.\\]\n`));
  const shown = text.split("\nDiff:\n")[1];
  const note = /\n\[(\d+) more characters of the diff were left out\. Read the whole change with git show improve\/12-reject-an-empty-workflow-name\.\]$/.exec(shown);
  assert.ok(note, shown.slice(-200));
  const body = shown.slice(0, note.index);
  assert.ok(body.length <= DIFF_LENGTH);
  assert.ok(body.endsWith("+0123456789"));
  assert.equal(Number(note[1]), diff.trimEnd().length - body.length);
});

test("create's result names the number, branch, base, changes, and record", () => {
  assert.equal(
    createdText({ number: 12, title: "Reject an empty workflow name", branch: "improve/12-reject-an-empty-workflow-name", base: "main", baseCommit: "abcdef0123", files: ITEM.files, path: ITEM.path }),
    [
      "Pull request #12 created: Reject an empty workflow name",
      "Branch: improve/12-reject-an-empty-workflow-name, from main at abcdef0: 3 file(s) changed, +14 −2",
      `Record: ${ITEM.path}`,
      "The working folder is on that branch, with nothing left to commit.",
    ].join("\n"),
  );
});

test("the failures say what is wrong and what to do", () => {
  assert.equal(NOT_A_REPOSITORY_TEXT, "The working folder is not a git repository, so there is nothing to make a pull request from.");
  assert.equal(nothingToPublishText("main"), "There is nothing to publish: the working folder is the same as main. Make the change first.");
  assert.equal(noBaseText("develop", ["main", "next"]), "The branch develop, which changes start from, does not exist. The branches are: main, next. Tell the user to set baseBranch in the harness's Pull requests options to one of them.");
  assert.equal(noBaseText("", []), "There is no branch to start changes from: the repository has no main or master branch, and the working folder is on no branch. The repository has no branches. Tell the user to set baseBranch in the harness's Pull requests options.");
  assert.equal(noBaseText("", ["trunk", "1-add-a"]), "There is no branch to start changes from: the repository has no main or master branch, and the working folder is on no branch. The branches are: trunk, 1-add-a. Tell the user to set baseBranch in the harness's Pull requests options to one of them.");
  assert.equal(upstreamNoBaseText("/up", ["main", "next"]), "The upstream /up is on no branch (a detached HEAD), so there is no branch to start changes from. Its branches are: main, next. Tell the user to set baseBranch in the harness's Pull requests options to one of them.");
  assert.equal(upstreamNoBaseText("/up", []), "The upstream /up has no commits yet, so there is nothing to start changes from. Tell the user to make a first commit in it.");
  assert.equal(alreadyPublishedText(3, "improve/3-x"), "This change is already pull request #3 (branch improve/3-x). Call pull_request_start before you make a new change.");
  assert.equal(NO_COMMIT_TEXT, "The working folder has no commit yet. Call pull_request_start first, then make the change.");
  assert.equal(unstashableText(2), "The working folder has no commit yet, so its 2 uncommitted file(s) cannot be stashed. Tell the user to commit or remove them.");
  assert.equal(invalidOptionText("The branchPrefix option is bad."), "The branchPrefix option is bad. Tell the user to change it in the harness's Pull requests options.");
  assert.equal(NOT_RESERVED_TEXT, "This pull request's number was let go before it was recorded. Call pull_request_create again.");
  assert.equal(NODE_CLOSED_TEXT, "The agent closed while this pull request waited for its number. Nothing was recorded.");
  assert.equal(recordExistsText(4, "/records/Pod"), "A record of pull request #4 is already in /records/Pod; it was not overwritten. Tell the user.");
  assert.equal(unknownRequestText("merge"), 'The pull-requests store does not answer "merge".');
  assert.equal(branchExistsReason("improve/3-x"), "it already has a branch improve/3-x");
  assert.equal(fetchExitReason(128), "git fetch ended with exit code 128");
  assert.equal(gitFailedText(["fetch", "--quiet"], { exitCode: 1, stdout: "", stderr: Array.from({ length: GIT_FAILED_LINES + 2 }, (_, i) => `line ${i}`).join("\n") }), `git fetch failed: ${Array.from({ length: GIT_FAILED_LINES }, (_, i) => `line ${i + 2}`).join("\n")}`);
  assert.equal(notFoundText(9, [1, 2, 3]), "There is no pull request #9. The pull requests are #1, #2, #3.");
  assert.equal(notFoundText(9, []), "There is no pull request #9. There are no pull requests yet.");
  assert.match(upstreamUnavailableText("/up", "missing"), /^The upstream \/up does not exist\. /);
  assert.match(upstreamUnavailableText("/up", "not-a-repository"), /^The upstream \/up is not a git repository\. /);
  assert.equal(upstreamUnavailableText("/up", "unreadable", "Operation not permitted"), "The upstream /up cannot be read from the sandbox (git said: Operation not permitted). Tell the user: commands must be allowed to read it (os-sandbox sandboxReadScope all), or the upstream option must name another folder.");
  assert.equal(
    deliveryFailedText("improve/3-x", "/up", "a branch improve/3-x is already there"),
    "The pull request's branch improve/3-x could not be delivered to /up: a branch improve/3-x is already there. The branch is still in the working folder; no pull request was recorded. Tell the user.",
  );
});
