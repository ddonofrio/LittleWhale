import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createPullRequest, startChange } from "./operations.mjs";
import { DIFF_CUT_LINE, MAX_DIFF_BYTES } from "./record.mjs";
import { isolatedArgv } from "./plugin.mjs";
import { openAtLimitText, openBelowLimitText, tooManyOpenText } from "./texts.mjs";

const HEAD = "a".repeat(40);
const OK = (stdout = "") => ({ exitCode: 0, stdout, stderr: "" });
const NO = (stderr = "") => ({ exitCode: 1, stdout: "", stderr });

/** A working folder with a `.git` of its own, removed when the test ends. */
function folder(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-pr-ops-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".git"));
  return root;
}

/**
 * An io whose git answers from `answer(args)` (the first rule whose key starts the command's arguments wins) and
 * whose host answers from `hosts[op]`. Every git command and host request is kept, in order.
 */
function fakeIo(t, { rules = [], hosts = {}, settings = {} } = {}) {
  const environment = folder(t);
  const calls = [];
  const requests = [];
  const defaults = [
    [["rev-parse", "--show-toplevel"], () => OK(`${environment}\n`)],
    [["for-each-ref"], () => OK("")],
    [["status"], () => OK("")],
    [["checkout"], () => OK("")],
    [["rev-parse", "HEAD"], () => OK(`${HEAD}\n`)],
    [["log"], () => OK("Subject\n")],
  ];
  const io = {
    environment,
    settings: { upstream: null, baseBranch: "", authorName: "LittleWhale", authorEmail: "agent@littlewhale.invalid", ...settings },
    now: () => new Date("2026-12-13T10:00:00.000Z"),
    async git(args) {
      calls.push(args);
      for (const [start, answer] of [...rules, ...defaults]) {
        if (start.every((part, index) => args[index] === part)) return answer(args);
      }
      return OK("");
    },
    async host(op, params) {
      requests.push({ op, params });
      const answer = hosts[op];
      if (typeof answer === "function") return answer(params);
      if (answer !== undefined) return answer;
      if (op === "list") return { repository: { name: "env", path: environment }, items: [] };
      return null;
    },
  };
  return { io, calls, requests };
}

/** Rules under which only the refs named exist. */
const refs = (...names) => [[["rev-parse", "--verify", "--quiet"], (args) => (names.includes(args[3].replace(/\^\{commit\}$/, "")) ? OK(HEAD) : NO())]];

test("without an upstream or a baseBranch, the base is main, then master, then the base of the last start, then the checked-out branch", async (t) => {
  const cases = [
    { names: ["refs/heads/main", "refs/heads/master"], current: "work", remembered: null, base: "main" },
    { names: ["refs/heads/master", "refs/heads/work"], current: "work", remembered: null, base: "master" },
    { names: ["refs/heads/trunk", "refs/heads/1-add-a"], current: "1-add-a", remembered: { base: "trunk", commit: HEAD }, base: "trunk" },
    { names: ["refs/heads/trunk"], current: "trunk", remembered: null, base: "trunk" },
  ];
  for (const { names, current, remembered, base } of cases) {
    const { io, requests } = fakeIo(t, {
      rules: [...refs(...names, "HEAD"), [["symbolic-ref"], () => OK(`${current}\n`)]],
      hosts: { base: remembered },
    });
    assert.match(await startChange(io), new RegExp(`\\(branch ${base}\\)`));
    assert.deepEqual(requests.find((request) => request.op === "start").params, { base, commit: HEAD });
  }
});

test("a baseBranch that exists is the base, ahead of main", async (t) => {
  const { io } = fakeIo(t, { rules: refs("refs/heads/main", "refs/heads/develop", "HEAD"), settings: { baseBranch: "develop" } });
  assert.match(await startChange(io), /\(branch develop\)/);
});

test("with an upstream, the fetch prunes, and the base is baseBranch, else the branch the upstream has checked out", async (t) => {
  const upstream = folder(t);
  for (const [baseBranch, base] of [["", "develop"], ["release", "release"]]) {
    const { io, calls } = fakeIo(t, {
      settings: { upstream, baseBranch },
      rules: [...refs("refs/remotes/upstream/develop", "refs/remotes/upstream/release", "HEAD"), [["ls-remote"], () => OK("ref: refs/heads/develop\tHEAD\n")]],
    });
    assert.match(await startChange(io), new RegExp(`\\(branch ${base}\\)`));
    assert.deepEqual(calls.find((args) => args[0] === "fetch"), ["fetch", "--no-tags", "--prune", "--quiet", "--", upstream, "+refs/heads/*:refs/remotes/upstream/*"]);
  }
});

test("an upstream fetch that fails for another reason than reading the upstream is reported in git's words", async (t) => {
  const upstream = folder(t);
  const { io } = fakeIo(t, { settings: { upstream }, rules: [[["fetch"], () => ({ exitCode: 1, stdout: "", stderr: "error: cannot open '.git/FETCH_HEAD': Operation not permitted\n" })]] });
  await assert.rejects(startChange(io), (error) => error.code === "GIT_FAILED" && error.message === "git fetch failed: error: cannot open '.git/FETCH_HEAD': Operation not permitted");
});

test("an upstream fetch that cannot read the upstream says what the user can change", async (t) => {
  const upstream = folder(t);
  const { io } = fakeIo(t, { settings: { upstream }, rules: [[["fetch"], () => ({ exitCode: 128, stdout: "", stderr: `fatal: '${upstream}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n` })]] });
  await assert.rejects(startChange(io), (error) => error.code === "UPSTREAM_UNAVAILABLE" && error.message.endsWith("Tell the user: commands must be allowed to read it (os-sandbox sandboxReadScope all), or the upstream option must name another folder."));
});

test("a .git that belongs to a repository around the working folder is no repository of its own", async (t) => {
  const { io } = fakeIo(t, { rules: [[["rev-parse", "--show-toplevel"], () => OK("/somewhere/else\n")]] });
  await assert.rejects(startChange(io), (error) => error.code === "NOT_A_REPOSITORY");
});

test("pull_request_start neither reads nor writes .git/info/exclude; git status and the stash leave .littlewhale out", async (t) => {
  const { io, calls } = fakeIo(t, { rules: [[["check-ignore"], () => NO()], ...refs("refs/heads/main", "HEAD"), [["status"], () => OK(" M a.txt\0")]] });
  await startChange(io);
  assert.equal(calls.some((args) => args.includes("--git-path")), false);
  assert.deepEqual(calls.find((args) => args[0] === "status").slice(-3), ["--", ".", ":(exclude).littlewhale"]);
  assert.deepEqual(calls.find((args) => args.includes("stash")).slice(-3), ["--", ".", ":(exclude).littlewhale"]);
});

test("in a repository that ignores .littlewhale, the tools name no path git ignores: git would refuse the command", async (t) => {
  const ignored = [["check-ignore"], () => OK()];
  const started = fakeIo(t, { rules: [ignored, ...refs("refs/heads/main", "HEAD"), [["status"], () => OK(" M a.txt\0")]] });
  await startChange(started.io);
  assert.deepEqual(started.calls.find((args) => args[0] === "check-ignore"), ["check-ignore", "--", ".littlewhale", ".littlewhale/"]);
  assert.deepEqual(started.calls.find((args) => args[0] === "status").slice(-3), ["--untracked-files=all", "--", "."]);
  assert.deepEqual(started.calls.find((args) => args.includes("stash")).slice(-2), ["--", "."]);
  assert.equal(started.calls.some((args) => args.includes(":(exclude).littlewhale")), false);

  const created = fakeIo(t, { rules: [ignored, ...createRules()], hosts: reserved });
  await createPullRequest(created.io, { title: "Add a", body: "Why." });
  assert.deepEqual(created.calls.find((args) => args[0] === "add"), ["add", "-A", "--", "."]);
  assert.equal(created.calls.some((args) => args.includes(":(exclude).littlewhale")), false);
});

/** Rules for a create whose change is in the index, on a folder started from `main` at HEAD's parent. */
function createRules({ diff = "diff\n", indexIsHead = false } = {}) {
  return [
    ...refs("refs/heads/main", "HEAD"),
    [["merge-base", "--is-ancestor"], () => OK()],
    [["merge-base"], () => OK(`${"b".repeat(40)}\n`)],
    [["diff", "--cached", "--quiet", "HEAD"], () => (indexIsHead ? OK() : NO())],
    [["diff", "--cached", "--quiet"], () => NO()],
    [["for-each-ref", "--format=%(refname:short)", "refs/heads/"], () => OK("main\n1-add-a\n")],
    [["diff", "--numstat"], () => OK("1\t0\ta.txt\0")],
    [["diff", "--no-color"], () => OK(diff)],
  ];
}

const reserved = { begin: { token: "t", number: 2, branch: "2-add-a" }, finish: { number: 2, branch: "2-add-a", path: "/records/0002-add-a.md" } };

test("pull_request_create starts from the base the last pull_request_start chose, without asking git for it again", async (t) => {
  const { io, calls } = fakeIo(t, { rules: createRules(), hosts: { ...reserved, base: { base: "main", commit: "c".repeat(40) } } });
  const text = await createPullRequest(io, { title: "Add a", body: "Why." });
  assert.match(text, /^Pull request #2 created: Add a\nBranch: 2-add-a, from main at ccccccc:/);
  assert.equal(calls.some((args) => args[0] === "fetch" || args[0] === "ls-remote"), false);
  assert.deepEqual(calls.find((args) => args[0] === "merge-base"), ["merge-base", "--is-ancestor", "c".repeat(40), "HEAD"]);
});

test("pull_request_create sends the host the branches the working folder has, so a number whose branch is left over is skipped", async (t) => {
  const { io, requests } = fakeIo(t, { rules: createRules(), hosts: reserved });
  await createPullRequest(io, { title: "Add a", body: "Why." });
  assert.deepEqual(requests.find((request) => request.op === "begin").params, { title: "Add a", branches: ["main", "1-add-a"] });
});

test("pull_request_create sends the host a patch already cut to what a record keeps", async (t) => {
  const line = `${"x".repeat(99)}\n`;
  const { io, requests } = fakeIo(t, { rules: createRules({ diff: line.repeat(Math.ceil((MAX_DIFF_BYTES + 1000) / line.length)) }), hosts: reserved });
  await createPullRequest(io, { title: "Add a", body: "Why." });
  const sent = requests.find((request) => request.op === "finish").params.diff;
  assert.ok(Buffer.byteLength(sent) <= MAX_DIFF_BYTES + DIFF_CUT_LINE.length + 1);
  assert.ok(sent.endsWith(`${DIFF_CUT_LINE}\n`));
});

/** A host's list of `open` pull requests, numbered from 1, whose branches the rules say exist. */
const openItems = (count, environment) => ({
  repository: { name: "env", path: environment },
  items: Array.from({ length: count }, (_, index) => ({ number: count - index, state: "open", branch: `${count - index}-x`, base: "main", baseCommit: "b".repeat(40), commit: "d".repeat(40) })),
});

/** Rules under which no open pull request's change is in its base and every branch is still there. */
const stillOpen = [
  [["merge-base", "--is-ancestor", "d".repeat(40)], () => NO()],
  [["cherry"], () => OK("+ dddd\n")],
];

test("pull_request_start counts the open pull requests against maxOpen", async (t) => {
  for (const [count, line] of [[1, openBelowLimitText(1, 2)], [2, openAtLimitText(2, 2)]]) {
    const branches = Array.from({ length: count }, (_, index) => `refs/heads/${index + 1}-x`);
    const { io } = fakeIo(t, { rules: [...stillOpen, ...refs("refs/heads/main", "HEAD", ...branches)], hosts: { list: () => openItems(count, io.environment) }, settings: { maxOpen: 2 } });
    assert.equal((await startChange(io)).split("\n").at(-1), line);
  }
});

test("pull_request_create at maxOpen is refused before anything is staged, committed, or branched", async (t) => {
  const { io, calls, requests } = fakeIo(t, {
    rules: [...stillOpen, ...refs("refs/heads/main", "HEAD", "refs/heads/1-x", "refs/heads/2-x"), ...createRules()],
    hosts: { ...reserved, list: () => openItems(2, io.environment) },
    settings: { maxOpen: 2 },
  });
  await assert.rejects(createPullRequest(io, { title: "Add a", body: "Why." }), (error) => error.code === "TOO_MANY_OPEN" && error.message === tooManyOpenText(2, 2));
  assert.equal(calls.some((args) => ["add", "commit", "reset"].includes(args[0]) || (args[0] === "checkout" && args.includes("-b"))), false);
  assert.equal(requests.some((request) => request.op === "begin"), false);
});

test("pull_request_create frees the place of a pull request whose branch was merged, before it counts", async (t) => {
  const { io, requests } = fakeIo(t, {
    rules: [[["merge-base", "--is-ancestor", "d".repeat(40)], () => OK()], ...createRules()],
    hosts: { ...reserved, list: () => openItems(2, io.environment) },
    settings: { maxOpen: 2 },
  });
  await createPullRequest(io, { title: "Add a", body: "Why." });
  assert.deepEqual(requests.find((request) => request.op === "states").params, { changes: [{ number: 2, state: "merged" }, { number: 1, state: "merged" }] });
  assert.ok(requests.some((request) => request.op === "begin"));
});

test("isolatedArgv keeps the user's and the system's git configuration out on a POSIX host", () => {
  assert.deepEqual(isolatedArgv(["/usr/bin/env", "A=1", "git", "status"], "darwin"), ["/usr/bin/env", "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "A=1", "git", "status"]);
});
