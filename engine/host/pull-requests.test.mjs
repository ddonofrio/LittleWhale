import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseRecord } from "../tools/pull-requests/record.mjs";
import { prefixProblem } from "../tools/pull-requests/naming.mjs";
import { invalidOptionText, NODE_CLOSED_TEXT, NOT_RESERVED_TEXT, recordExistsText, tooManyOpenText, unknownRequestText } from "../tools/pull-requests/texts.mjs";
import { createPullRequests, deliveryArgs } from "./pull-requests.mjs";

const SHA = (letter) => letter.repeat(40);

/** Temporary folders: the engine's home, a working folder, and an upstream. */
function places(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-prs-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ["home", "work/LittleWhale", "up/LittleWhale"]) mkdirSync(join(root, name), { recursive: true });
  return { root, home: join(root, "home"), environment: join(root, "work/LittleWhale"), upstream: join(root, "up/LittleWhale") };
}

/** Settings as settings.mjs resolves them. */
const settings = (where, extra = {}) => ({ folder: join(where.home, "pull-requests"), upstream: null, baseBranch: "", branchPrefix: "", authorName: "LittleWhale", authorEmail: "agent@littlewhale.invalid", maxOpen: null, ...extra });

/** A git runner that records each call and answers from `answers(args)`. */
function fakeGit(answers = () => ({ exitCode: 0, stdout: "", stderr: "" })) {
  const calls = [];
  const git = async (args, options) => {
    calls.push({ args, cwd: options.cwd });
    return answers(args);
  };
  return { git, calls };
}

const RECORD = (title) => ({ title, body: `Why: ${title}.`, base: "main", baseCommit: SHA("a"), commit: SHA("b"), files: [{ path: "a.js", additions: 2, deletions: 1 }] });

/** Begin and finish one pull request. */
async function publish(store, context, title, diff = "diff --git a/a.js b/a.js\n") {
  const begun = await store.request(context, { op: "begin", title });
  return { begun, finished: await store.request(context, { op: "finish", token: begun.token, record: RECORD(title), diff }) };
}

test("pull requests are numbered from 1, recorded as two files in a folder named after the repository", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git, now: () => new Date("2026-12-13T10:00:00.000Z") });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { branchPrefix: "improve/" }) };
  const { begun, finished } = await publish(store, context, "Reject an empty workflow name");
  assert.equal(begun.number, 1);
  assert.equal(begun.branch, "improve/1-reject-an-empty-workflow-name");
  const folder = join(where.home, "pull-requests", "LittleWhale");
  assert.equal(finished.path, join(folder, "0001-reject-an-empty-workflow-name.md"));
  assert.deepEqual(readdirSync(folder).sort(), ["0001-reject-an-empty-workflow-name.diff", "0001-reject-an-empty-workflow-name.md", "repository.json"]);
  assert.equal(JSON.parse(readFileSync(join(folder, "repository.json"), "utf8")).path, where.environment);
  const record = parseRecord(readFileSync(finished.path, "utf8"));
  assert.equal(record.state, "open");
  assert.equal(record.repository, where.environment);
  assert.equal(record.author, "LittleWhale <agent@littlewhale.invalid>");
  assert.equal(record.createdAt, "2026-12-13T10:00:00.000Z");
  assert.equal(readFileSync(join(folder, "0001-reject-an-empty-workflow-name.diff"), "utf8"), "diff --git a/a.js b/a.js\n");
  const second = await publish(store, context, "Add tests");
  assert.equal(second.begun.number, 2);
});

test("a number is never reused, even after its record is removed", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  const { finished } = await publish(store, context, "One");
  rmSync(finished.path);
  assert.equal((await publish(store, context, "Two")).begun.number, 2);
});

test("an aborted pull request frees its number and the lock", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  const begun = await store.request(context, { op: "begin", title: "One" });
  await store.request(context, { op: "abort", token: begun.token });
  assert.equal((await store.request(context, { op: "begin", title: "One" })).number, 1);
});

test("two repositories with the same folder name get folders of their own", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  await publish(store, { node: "n1", environment: where.environment, settings: settings(where) }, "Here");
  const other = await publish(store, { node: "n1", environment: where.upstream, settings: settings(where) }, "There");
  assert.equal(other.begun.number, 1);
  assert.equal(other.finished.path, join(where.home, "pull-requests", "LittleWhale-2", "0001-there.md"));
});

test("pull requests of one repository are created one at a time", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  const first = await store.request(context, { op: "begin", title: "First" });
  // Without the lock the second begin would read the same last number and be given 1 too.
  const second = store.request(context, { op: "begin", title: "Second" });
  await store.request(context, { op: "finish", token: first.token, record: RECORD("First"), diff: "" });
  assert.equal((await second).number, 2);
});

test("with maxOpen pull requests open, a begin is refused without a number, a lock, or a git command", async (t) => {
  const where = places(t);
  const { git, calls } = fakeGit();
  const store = createPullRequests({ git });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { maxOpen: 2 }) };
  await publish(store, context, "One");
  await publish(store, context, "Two");
  await assert.rejects(store.request(context, { op: "begin", title: "Three" }), (error) => {
    assert.equal(error.code, "TOO_MANY_OPEN");
    assert.equal(error.message, tooManyOpenText(2, 2));
    return true;
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(readdirSync(join(where.home, "pull-requests", "LittleWhale")).filter((name) => name.endsWith(".md")).length, 2);
  // The lock was given back: a record that leaves the open state frees a place for the next begin.
  const { items } = await store.request(context, { op: "list" });
  await store.request(context, { op: "states", changes: [{ number: items[0].number, state: "merged" }] });
  assert.equal((await store.request(context, { op: "begin", title: "Three" })).number, 3);
});

test("without maxOpen, any number of pull requests may be open", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { maxOpen: null }) };
  for (const title of ["One", "Two", "Three"]) await publish(store, context, title);
  assert.equal((await store.request(context, { op: "begin", title: "Four" })).number, 4);
});

test("two begins at the limit's edge: the second waits for the first's record and is refused", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { maxOpen: 1 }) };
  const first = await store.request(context, { op: "begin", title: "First" });
  const second = store.request({ ...context, node: "n2" }, { op: "begin", title: "Second" });
  await store.request(context, { op: "finish", token: first.token, record: RECORD("First"), diff: "" });
  await assert.rejects(second, (error) => error.code === "TOO_MANY_OPEN" && error.message === tooManyOpenText(1, 1));
});

test("a held number is let go when its node closes", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  await store.request(context, { op: "begin", title: "First" });
  store.release("n1");
  assert.equal((await store.request({ ...context, node: "n2" }, { op: "begin", title: "Second" })).number, 1);
});

test("with an upstream, the branch is fetched into it after checking it has none, and the record names the upstream", async (t) => {
  const where = places(t);
  const { git, calls } = fakeGit((args) => (args.includes("rev-parse") ? { exitCode: 1, stdout: "", stderr: "" } : { exitCode: 0, stdout: "", stderr: "" }));
  const store = createPullRequests({ git });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { upstream: where.upstream, branchPrefix: "improve/" }) };
  const { finished } = await publish(store, context, "Add tests");
  assert.deepEqual(calls, [
    { args: ["-C", where.upstream, "rev-parse", "--verify", "--quiet", "refs/heads/improve/1-add-tests"], cwd: where.upstream },
    { args: deliveryArgs(where.upstream, where.environment, "improve/1-add-tests"), cwd: where.upstream },
  ]);
  assert.deepEqual(deliveryArgs("/up", "/work", "b"), ["-C", "/up", "fetch", "--no-tags", "--", "/work", "refs/heads/b:refs/heads/b"]);
  assert.equal(parseRecord(readFileSync(finished.path, "utf8")).repository, where.upstream);
});

test("a delivery that fails records nothing, says the branch is still in the working folder, and uses up the number", async (t) => {
  const where = places(t);
  const { git } = fakeGit((args) => (args.includes("fetch") ? { exitCode: 128, stdout: "", stderr: "fatal: could not read from remote" } : { exitCode: 1, stdout: "", stderr: "" }));
  const store = createPullRequests({ git });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { upstream: where.upstream }) };
  const begun = await store.request(context, { op: "begin", title: "Add tests" });
  await assert.rejects(store.request(context, { op: "finish", token: begun.token, record: RECORD("Add tests"), diff: "" }), (error) => {
    assert.equal(error.code, "DELIVERY_FAILED");
    assert.match(error.message, /^The pull request's branch 1-add-tests could not be delivered to .*: fatal: could not read from remote\. The branch is still in the working folder/);
    return true;
  });
  assert.equal((await store.request(context, { op: "list" })).items.length, 0);
  assert.equal((await store.request(context, { op: "begin", title: "Again" })).number, 2);
});

test("a branch the upstream already has is not overwritten", async (t) => {
  const where = places(t);
  const { git, calls } = fakeGit(() => ({ exitCode: 0, stdout: SHA("c"), stderr: "" }));
  const store = createPullRequests({ git });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { upstream: where.upstream }) };
  const begun = await store.request(context, { op: "begin", title: "Add tests" });
  await assert.rejects(store.request(context, { op: "finish", token: begun.token, record: RECORD("Add tests"), diff: "" }), /could not be delivered to .*: it already has a branch 1-add-tests/);
  assert.equal(calls.some((call) => call.args.includes("fetch")), false);
});

test("a list is newest first with each record's path, and a read gives the diff", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  await publish(store, context, "One", "diff one\n");
  await publish(store, context, "Two", "diff two\n");
  const list = await store.request(context, { op: "list" });
  assert.deepEqual(list.repository, { name: "LittleWhale", path: where.environment });
  assert.deepEqual(list.items.map((item) => [item.number, item.title, item.path.endsWith(`000${item.number}-${item.title.toLowerCase()}.md`)]), [[2, "Two", true], [1, "One", true]]);
  const read = await store.request(context, { op: "read", number: 1 });
  assert.equal(read.item.title, "One");
  assert.equal(read.diff, "diff one\n");
  await assert.rejects(store.request(context, { op: "read", number: 5 }), (error) => error.code === "NOT_FOUND" && error.message === "There is no pull request #5. The pull requests are #1, #2.");
});

test("a list of a repository with no records is empty, and creates no folder", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const list = await store.request({ node: "n1", environment: where.environment, settings: settings(where) }, { op: "list" });
  assert.deepEqual(list.items, []);
  assert.deepEqual(readdirSync(where.home), []);
});

test("a state change rewrites the record's state and update time", async (t) => {
  const where = places(t);
  let time = "2026-12-13T10:00:00.000Z";
  const store = createPullRequests({ git: fakeGit().git, now: () => new Date(time) });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  const { finished } = await publish(store, context, "One");
  time = "2026-12-14T08:00:00.000Z";
  await store.request(context, { op: "states", changes: [{ number: 1, state: "merged" }, { number: 9, state: "closed" }, { number: 1, state: "bogus" }] });
  const record = parseRecord(readFileSync(finished.path, "utf8"));
  assert.equal(record.state, "merged");
  assert.equal(record.updatedAt, "2026-12-14T08:00:00.000Z");
  assert.equal(record.createdAt, "2026-12-13T10:00:00.000Z");
});

test("a branch prefix git could misread is refused before a number is taken", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  await assert.rejects(store.request({ node: "n1", environment: where.environment, settings: settings(where, { branchPrefix: "--upload-pack=x " }) }, { op: "begin", title: "x" }), (error) => error.code === "INVALID_OPTION" && error.message === invalidOptionText(prefixProblem("--upload-pack=x ")));
});

test("a record is never overwritten", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  const begun = await store.request(context, { op: "begin", title: "One" });
  const folder = join(where.home, "pull-requests", "LittleWhale");
  writeFileSync(join(folder, "0001-one.md"), "someone else's");
  await assert.rejects(store.request(context, { op: "finish", token: begun.token, record: RECORD("One"), diff: "" }), (error) => error.code === "RECORD_EXISTS" && error.message === recordExistsText(1, folder));
  assert.equal(readFileSync(join(folder, "0001-one.md"), "utf8"), "someone else's");
});

test("an unknown request is refused", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  await assert.rejects(store.request({ node: "n1", environment: where.environment, settings: settings(where) }, { op: "merge" }), (error) => error.code === "UNKNOWN_REQUEST" && error.message === unknownRequestText("merge"));
  await assert.rejects(store.request({ node: "n1", environment: where.environment, settings: settings(where) }, { op: "finish", token: "nope", record: RECORD("x"), diff: "" }), (error) => error.code === "NOT_RESERVED" && error.message === NOT_RESERVED_TEXT);
});

test("a number whose branch the working folder already has is skipped", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where, { branchPrefix: "improve/" }) };
  const begun = await store.request(context, { op: "begin", title: "Add a", branches: ["main", "improve/1-add-a", "improve/2-add-a", "3-add-a"] });
  assert.deepEqual([begun.number, begun.branch], [3, "improve/3-add-a"]);
});

test("the base a start chose is kept per working folder and repository, for the create that follows", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  assert.equal(await store.request(context, { op: "base" }), null);
  await store.request(context, { op: "start", base: "trunk", commit: SHA("c") });
  assert.deepEqual(await store.request({ ...context, node: "n2" }, { op: "base" }), { base: "trunk", commit: SHA("c") });
  assert.equal(await store.request({ ...context, environment: where.upstream }, { op: "base" }), null);
  await store.request(context, { op: "start", base: "--evil", commit: "HEAD~1" });
  assert.equal(await store.request(context, { op: "base" }), null);
});

test("a begin still waiting when its node closes gives up instead of taking the lock", async (t) => {
  const where = places(t);
  const store = createPullRequests({ git: fakeGit().git });
  const context = (node) => ({ node, environment: where.environment, settings: settings(where) });
  const first = await store.request(context("a"), { op: "begin", title: "First" });
  const waiting = store.request(context("b"), { op: "begin", title: "Second" });
  store.release("b");
  await store.request(context("a"), { op: "abort", token: first.token });
  await assert.rejects(waiting, (error) => error.code === "NODE_CLOSED" && error.message === NODE_CLOSED_TEXT);
  assert.equal((await store.request(context("c"), { op: "begin", title: "Third" })).number, 1);
});

test("a number held past the lock's time-out is let go, and the next begin gets it", async (t) => {
  const where = places(t);
  const messages = [];
  const store = createPullRequests({ git: fakeGit().git, lockTimeoutMs: 1, log: (_level, message) => messages.push(message) });
  const context = { node: "n1", environment: where.environment, settings: settings(where) };
  const first = await store.request(context, { op: "begin", title: "First" });
  assert.equal((await store.request({ ...context, node: "n2" }, { op: "begin", title: "Second" })).number, 1);
  await assert.rejects(store.request(context, { op: "finish", token: first.token, record: RECORD("First"), diff: "" }), (error) => error.code === "NOT_RESERVED");
  assert.equal(messages.length, 1);
});
