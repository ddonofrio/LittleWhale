import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, pullRequestSettings, resolvePlace, SOURCE_ROOT } from "./settings.mjs";

const PLACES = { home: "/engine", environment: "/env", user: "/me" };

test("a place resolves <home> to the engine's home, ~ to the user's, <source> to LittleWhale's code", () => {
  assert.equal(resolvePlace("<home>/pull-requests", PLACES, "/engine"), "/engine/pull-requests");
  assert.equal(resolvePlace("~/reviews", PLACES, "/engine"), "/me/reviews");
  assert.equal(resolvePlace("~", PLACES, "/engine"), "/me");
  assert.equal(resolvePlace("<source>", PLACES, "/env"), SOURCE_ROOT);
  assert.equal(resolvePlace("/abs/x/", PLACES, "/env"), "/abs/x");
  assert.equal(resolvePlace("reviews", PLACES, "/engine"), "/engine/reviews");
  assert.equal(resolvePlace("../project", PLACES, "/env"), "/project");
});

test("<source> is the repository that holds the engine", () => {
  assert.match(SOURCE_ROOT, /[^/]$/);
  assert.ok(new URL(`file://${SOURCE_ROOT}/engine/README.md`));
});

test("the settings take the defaults when the feature is not part of the harness", () => {
  assert.deepEqual(pullRequestSettings(undefined, PLACES), {
    folder: "/engine/pull-requests",
    upstream: null,
    baseBranch: "",
    branchPrefix: "",
    authorName: "LittleWhale",
    authorEmail: "agent@littlewhale.invalid",
  });
  assert.equal(DEFAULTS.pullRequestsFolder, "<home>/pull-requests");
});

test("empty texts take the defaults, and set ones are used, trimmed", () => {
  const empty = { pullRequestsFolder: "", upstream: "  ", baseBranch: "", branchPrefix: "", authorName: "", authorEmail: "" };
  assert.deepEqual(pullRequestSettings(empty, PLACES), pullRequestSettings({}, PLACES));
  const set = { pullRequestsFolder: "~/prs", upstream: "/work/app", baseBranch: " develop ", branchPrefix: "improve/", authorName: "Orca", authorEmail: "orca@pod.invalid" };
  assert.deepEqual(pullRequestSettings(set, PLACES), { folder: "/me/prs", upstream: "/work/app", baseBranch: "develop", branchPrefix: "improve/", authorName: "Orca", authorEmail: "orca@pod.invalid" });
});

test("an upstream that is the working folder itself is no upstream", () => {
  assert.equal(pullRequestSettings({ upstream: "/env" }, PLACES).upstream, null);
  assert.equal(pullRequestSettings({ upstream: "." }, PLACES).upstream, null);
});
