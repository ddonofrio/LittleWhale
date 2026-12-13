// The pull-requests feature's maxOpen option through the public API, on the scripted model: with no limit the start
// counts the open pull requests; below the limit it counts them against it; at the limit the start says no more can
// be published and the create refuses, leaving the working folder as it was; and a branch merged in the repository
// frees a place for the next create without anyone listing first.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { openAtLimitText, openBelowLimitText, openText, tooManyOpenText } from "../../../tools/pull-requests/texts.mjs";
import { git, gitOk, initRepository, writeFiles } from "../../../tools/pull-requests/e2e/repo.mjs";

const TOOLS = ["pull_request_start", "pull_request_create"];

/** Each tool result the lead's model read, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1).text);

/** The last line of a text. */
const lastLine = (text) => text.split("\n").at(-1);

/** The records of the working folder's repository under the engine's home. */
const recordsOf = (h) => readdirSync(join(h.home, "pull-requests", "env")).filter((name) => name.endsWith(".md")).sort();

/**
 * A harness under maxOpen whose lead publishes one pull request per title (start, write a file, create), then calls
 * `extra` steps. `h` is bound before the message is sent, so a step's `until` can reach the working folder.
 */
async function publish(t, maxOpen, titles, extra = (_h) => []) {
  let h;
  const handle = { get folder() { return h.folder; } };
  const steps = titles.flatMap((title, index) => [
    call("pull_request_start"),
    call("pull_request_create", { title, body: `Why ${title}.` }, { until: async () => writeFiles(h.folder, { [`change-${index + 1}.txt`]: `Change ${index + 1}\n` }) }),
  ]);
  h = await harness(t, {
    features: ["pull-requests"],
    options: { "pull-requests": { maxOpen } },
    agents: [{ tools: TOOLS }],
    script: [...steps, ...extra(handle), say("Done.")],
  });
  initRepository(h.folder);
  await h.send("Publish.");
  return h;
}

test("with no limit, the start counts the open pull requests and any number may be published", async (t) => {
  covers(t, "pull-requests.maxOpen:unlimited");
  const h = await publish(t, null, ["Add a greeting", "Add a farewell", "Add a song"], () => [call("pull_request_start")]);
  const results = resultsOf(h);
  assert.equal(results.filter((text) => text.startsWith("Pull request #")).length, 3);
  assert.equal(lastLine(results.at(-1)), openText(3));
});

test("below the limit, the start counts the open pull requests against it, and the create publishes", async (t) => {
  covers(t, "pull-requests.maxOpen:typical");
  const h = await publish(t, 3, ["Add a greeting", "Add a farewell"]);
  const results = resultsOf(h);
  assert.equal(lastLine(results[0]), openBelowLimitText(0, 3));
  assert.equal(lastLine(results[2]), openBelowLimitText(1, 3));
  assert.match(results[3], /^Pull request #2 created: Add a farewell\n/);
});

test("the largest limit is accepted and the node runs", async (t) => {
  covers(t, "pull-requests.maxOpen:max");
  const h = await publish(t, 1000, ["Add a greeting"], () => [call("pull_request_start")]);
  assert.equal(lastLine(resultsOf(h).at(-1)), openBelowLimitText(1, 1000));
});

test("at the limit, the start says so and the create refuses, leaving the working folder as it was", async (t) => {
  covers(t, "pull-requests.maxOpen:min", "pull-requests#open-limit");
  const h = await publish(t, 1, ["Add a greeting"], (handle) => [
    call("pull_request_start"),
    call("pull_request_create", { title: "Add a farewell", body: "Why." }, { until: async () => writeFiles(handle.folder, { "farewell.txt": "Bye.\n" }) }),
  ]);
  const results = resultsOf(h);
  assert.equal(lastLine(results[2]), openAtLimitText(1, 1));
  // The start itself still prepared the folder: on main's latest commit, on no branch.
  const main = git(h.folder, "rev-parse", "main");
  assert.equal(results.at(-1), `Error: ${tooManyOpenText(1, 1)}`);
  assert.equal(git(h.folder, "rev-parse", "HEAD"), main);
  assert.equal(gitOk(h.folder, "symbolic-ref", "-q", "HEAD"), false);
  assert.deepEqual(git(h.folder, "for-each-ref", "--format=%(refname:short)", "refs/heads/").split("\n"), ["1-add-a-greeting", "main"]);
  assert.equal(git(h.folder, "status", "--porcelain", "--", "farewell.txt"), "?? farewell.txt");
  assert.ok(existsSync(join(h.folder, "farewell.txt")));
  assert.deepEqual(recordsOf(h), ["0001-add-a-greeting.md"]);
});

test("a branch merged in the repository frees a place for the next create, without anyone listing first", async (t) => {
  covers(t, "pull-requests#merge-frees-place");
  const h = await publish(t, 1, ["Add a greeting"], (handle) => [
    call("pull_request_start"),
    // A person merges #1 (a fast-forward of main) after the start said the limit was reached, then the change is made.
    call("pull_request_create", { title: "Add a farewell", body: "Why." }, { until: async () => {
      git(handle.folder, "update-ref", "refs/heads/main", "refs/heads/1-add-a-greeting");
      writeFiles(handle.folder, { "farewell.txt": "Bye.\n" });
    } }),
  ]);
  const results = resultsOf(h);
  assert.equal(lastLine(results[2]), openAtLimitText(1, 1));
  assert.match(results.at(-1), /^Pull request #2 created: Add a farewell\n/);
  assert.deepEqual(recordsOf(h), ["0001-add-a-greeting.md", "0002-add-a-farewell.md"]);
});
