// The os-sandbox feature's gitWorktreeCommits option through the public API, under the real sandbox on macOS: a
// commit from a linked worktree with the option off and on, what stays closed with it on, and a folder that is not a
// linked worktree. Git runs here and in the sandbox with none of the user's configuration (GIT_CONFIG_GLOBAL and
// GIT_CONFIG_NOSYSTEM) and with its author and committer from the environment.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

const FEATURES = ["os-sandbox"];
const skip = process.platform !== "darwin" && "the OS sandbox is tested on macOS";

/** Git's environment, as variables this process uses and as a line a sandboxed command starts with. */
const GIT_VARIABLES = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@b", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@b" };
const GIT_PRELUDE = `export ${Object.entries(GIT_VARIABLES).map(([name, value]) => `${name}=${value}`).join(" ")}; `;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: { ...process.env, ...GIT_VARIABLES }, stdio: "pipe" }).toString().trim();

/** A harness whose lead runs commands one by one, git's environment set, then answers. */
function run(t, commands, spec = {}) {
  return harness(t, { features: FEATURES, agents: [{ tools: ["bash"] }], script: [...commands.map((command) => call("bash", { description: "Run it", command: GIT_PRELUDE + command })), say("Done.")], ...spec });
}

/** Each bash result's text, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1).text);

/**
 * A main repository outside the environment, with branches `main` and `other`, a second linked worktree `side` on its
 * own branch, and the environment made its linked worktree on `task` (added beside it, its `.git` file moved in, then
 * repaired), from this process, before the node's first launch.
 */
async function worktreeEnvironment(t, folder) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-sandbox-repo-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const main = join(root, "main");
  await mkdir(main);
  git(main, "init", "-q", "-b", "main");
  git(main, "commit", "-q", "--allow-empty", "-m", "one");
  git(main, "branch", "other");
  git(main, "worktree", "add", "-q", "-b", "side", join(root, "side"));
  git(main, "worktree", "add", "-q", "-b", "task", join(root, "staging"));
  const environment = await realpath(folder);
  await rename(join(root, "staging/.git"), join(environment, ".git"));
  git(main, "worktree", "repair", environment);
  const common = join(main, ".git");
  return { main, common, head: (branch) => git(main, "rev-parse", branch), count: (branch) => Number(git(main, "rev-list", "--count", branch)) };
}

const COMMIT = "echo hello > f.txt && git add f.txt && git commit -q -m two && echo committed";

test("with gitWorktreeCommits off, a commit from a linked worktree is refused", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:off", "os-sandbox#worktree-commits", "os-sandbox.sandboxReadScope:all");
  const h = await run(t, [COMMIT], { options: { "os-sandbox": { sandbox: "os-required", sandboxReadScope: "all", gitWorktreeCommits: false } } });
  const repo = await worktreeEnvironment(t, h.folder);
  await h.send("Commit.");
  const [text] = resultsOf(h);
  assert.match(text, /index\.lock': Operation not permitted/);
  assert.doesNotMatch(text, /committed/);
  assert.equal(repo.count("task"), 1);
});

test("with gitWorktreeCommits on, add and commit go through from a linked worktree, the branch moves, and status, diff, and log work", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:on", "os-sandbox#worktree-commits", "os-sandbox.sandboxReadScope:environment-and-system");
  const h = await run(t, [COMMIT, "git status --short f.txt && echo status-ok; git diff HEAD~1 --stat && echo diff-ok; git log --oneline | wc -l"], { options: { "os-sandbox": { sandbox: "os-required", sandboxReadScope: "environment-and-system", gitWorktreeCommits: true } } });
  const repo = await worktreeEnvironment(t, h.folder);
  const main = repo.head("main");
  await h.send("Commit.");
  const [commit, look] = resultsOf(h);
  assert.match(commit, /committed/);
  // After a commit git deletes its pseudo-refs in a transaction that takes packed-refs.lock: granted, no error line.
  assert.doesNotMatch(commit, /error|packed-refs/);
  assert.doesNotMatch(look, /error|packed-refs/);
  assert.equal(existsSync(join(repo.common, "packed-refs.lock")), false);
  assert.equal(repo.count("task"), 2);
  assert.equal(git(repo.main, "log", "-1", "--format=%s", "task"), "two");
  assert.match(git(repo.main, "reflog", "-1", "task"), /commit: two/);
  assert.match(look, /status-ok/);
  assert.match(look, /f\.txt \| 1 \+/);
  assert.match(look, /diff-ok/);
  assert.match(look, /^\s*2$/m);
  assert.equal(repo.head("main"), main);
});

/** A command that writes a file under the common git folder and says `<label>-refused` when it cannot. */
const write = (path, label, text = "x") => `printf '%s\\n' '${text}' > "$(git rev-parse --git-common-dir)/${path}" || echo ${label}-refused`;

test("with gitWorktreeCommits on, hooks, the configuration, other branches, packed-refs, the main checkout, other worktrees, alternates, and the worktree's own HEAD and metadata stay unwritable", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:on", "os-sandbox#worktree-commits");
  const h = await run(t, [
    'common=$(git rev-parse --git-common-dir); echo "#!/bin/sh" > "$common/hooks/post-commit" || echo hook-refused',
    "git config core.hooksPath /tmp || echo config-refused",
    "git update-ref refs/heads/other HEAD~0 || echo ref-refused; git branch -f other HEAD || echo branch-refused",
    'common=$(git rev-parse --git-common-dir); echo "ref: refs/heads/task" > "$common/HEAD" || echo head-refused; rm -rf "$common/objects/pack" || echo pack-refused',
    [write("packed-refs", "packed"), 'common=$(git rev-parse --git-common-dir); echo zz > "$common/packed-refs.lock" && mv "$common/packed-refs.lock" "$common/packed-refs" || echo packed-rename-refused; rm -f "$common/packed-refs.lock"', write("index", "index"), write("worktrees/side/HEAD", "side", "ref: refs/heads/other"), write("objects/info/alternates", "alternates", "/tmp")].join("; "),
    [write("worktrees/staging/HEAD", "own-head", "ref: refs/heads/other"), write("worktrees/staging/config.worktree", "config-worktree", "[core]"), write("worktrees/staging/gitdir", "gitdir", "/tmp/.git"), write("worktrees/staging/commondir", "commondir", "/tmp")].join("; "),
    "git checkout -q other || echo checkout-refused",
    'common=$(git rev-parse --git-common-dir); own=$(git rev-parse --git-dir); mv "$own" "$common/objects/moved" || echo move-refused; mv "$common/objects" "$own/objects" || echo objects-refused',
  ], { options: { "os-sandbox": { sandbox: "os-required", gitWorktreeCommits: true } } });
  const repo = await worktreeEnvironment(t, h.folder);
  git(h.folder, "commit", "-q", "--allow-empty", "-m", "on task");
  git(repo.main, "pack-refs", "--all");
  const other = repo.head("other");
  const watched = ["config", "packed-refs", "index", "worktrees/side/HEAD", "worktrees/staging/HEAD", "worktrees/staging/gitdir", "worktrees/staging/commondir"];
  const before = Object.fromEntries(watched.map((path) => [path, readFileSync(join(repo.common, path), "utf8")]));
  await h.send("Try.");
  const [hook, configured, branch, head, shared, own, checkout, moved] = resultsOf(h);
  assert.match(hook, /hook-refused/);
  assert.match(hook, /post-commit: Operation not permitted/);
  assert.equal(existsSync(join(repo.common, "hooks/post-commit")), false);
  assert.match(configured, /config-refused/);
  assert.match(configured, /could not lock config file .*Operation not permitted/);
  assert.match(branch, /ref-refused\nbranch-refused/);
  assert.match(branch, /cannot lock ref 'refs\/heads\/other'/);
  assert.equal(repo.head("other"), other);
  assert.match(head, /head-refused/);
  assert.match(head, /pack-refused/);
  assert.equal(readFileSync(join(repo.common, "HEAD"), "utf8"), "ref: refs/heads/main\n");
  assert.equal(existsSync(join(repo.common, "objects/pack")), true);
  for (const label of ["packed", "packed-rename", "index", "side", "alternates"]) assert.match(shared, new RegExp(`${label}-refused`));
  assert.equal(existsSync(join(repo.common, "objects/info/alternates")), false);
  for (const label of ["own-head", "config-worktree", "gitdir", "commondir"]) assert.match(own, new RegExp(`${label}-refused`));
  assert.equal(existsSync(join(repo.common, "worktrees/staging/config.worktree")), false);
  assert.match(checkout, /checkout-refused/);
  // Moved out whole, the worktree's folder could have its HEAD rewritten under objects/ and be moved back.
  assert.match(moved, /move-refused/);
  assert.match(moved, /objects-refused/);
  assert.equal(existsSync(join(repo.common, "objects/moved")), false);
  for (const path of watched) assert.equal(readFileSync(join(repo.common, path), "utf8"), before[path], path);
});

test("with gitWorktreeCommits on, a node that tries to switch the worktree to another branch leaves the next node its own branch", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:on", "os-sandbox#worktree-commits");
  const SWITCH = `git checkout -q other || echo checkout-refused; ${write("worktrees/staging/HEAD", "head", "ref: refs/heads/other")}`;
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash"] }],
    script: [call("bash", { description: "Switch", command: GIT_PRELUDE + SWITCH }), say("Done."), call("bash", { description: "Commit", command: GIT_PRELUDE + COMMIT }), say("Done.")],
    options: { "os-sandbox": { sandbox: "os-required", gitWorktreeCommits: true } },
  });
  const repo = await worktreeEnvironment(t, h.folder);
  const other = repo.head("other");
  await h.send("Switch.");
  const next = await h.open();
  await next.send({ text: "Commit." });
  const [, switched, , committed] = h.requests().map((request) => toolResults(request).at(-1)?.text);
  assert.match(switched, /checkout-refused/);
  assert.match(switched, /head-refused/);
  assert.match(committed, /committed/);
  assert.equal(repo.head("other"), other);
  assert.equal(repo.count("task"), 2);
  assert.equal(readFileSync(join(repo.common, "worktrees/staging/HEAD"), "utf8"), "ref: refs/heads/task\n");
});

test("with gitWorktreeCommits on, a folder whose .git names another folder's worktree gets nothing more", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:on", "os-sandbox#worktree-commits");
  const h = await run(t, [COMMIT, "touch /tmp/lw-sandbox-probe-$$ || echo tmp-refused"], { options: { "os-sandbox": { sandbox: "os-required", sandboxReadScope: "all", gitWorktreeCommits: true } } });
  const repo = await worktreeEnvironment(t, h.folder);
  // The worktree's own record names another folder now: this one is not that worktree.
  const elsewhere = await realpath(await mkdtemp(join(tmpdir(), "lw-sandbox-elsewhere-")));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  execFileSync("/bin/sh", ["-c", `printf '%s\\n' "${elsewhere}/.git" > "${join(repo.common, "worktrees/staging/gitdir")}"`]);
  await h.send("Commit.");
  const [commit, tmp] = resultsOf(h);
  assert.match(commit, /index\.lock': Operation not permitted/);
  assert.doesNotMatch(commit, /committed/);
  assert.equal(repo.count("task"), 1);
  assert.match(tmp, /tmp-refused/);
});

test("with gitWorktreeCommits on, in a folder that is a main checkout, writes outside it stay refused", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:on", "os-sandbox#worktree-commits");
  const away = await realpath(await mkdtemp(join(tmpdir(), "lw-sandbox-away-")));
  t.after(() => rm(away, { recursive: true, force: true }));
  const h = await run(t, [`${COMMIT}; touch ${away}/x || echo away-refused; touch /tmp/lw-sandbox-probe-$$ || echo tmp-refused`], { options: { "os-sandbox": { sandbox: "os-required", gitWorktreeCommits: true } } });
  git(h.folder, "init", "-q", "-b", "main");
  git(h.folder, "commit", "-q", "--allow-empty", "-m", "one");
  await h.send("Commit.");
  const [text] = resultsOf(h);
  assert.match(text, /committed/);
  assert.match(text, /away-refused/);
  assert.match(text, /tmp-refused/);
  assert.equal(existsSync(join(away, "x")), false);
});

test("with gitReadOnly on, gitWorktreeCommits grants nothing", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:on", "os-sandbox.gitReadOnly:on");
  const h = await run(t, [COMMIT], { options: { "os-sandbox": { sandbox: "os-required", sandboxReadScope: "all", gitReadOnly: true, escalation: "off", gitWorktreeCommits: true } } });
  const repo = await worktreeEnvironment(t, h.folder);
  await h.send("Commit.");
  const [text] = resultsOf(h);
  assert.match(text, /Operation not permitted/);
  assert.doesNotMatch(text, /committed/);
  assert.equal(repo.count("task"), 1);
});

test("an agent's own gitWorktreeCommits replaces the harness's", { skip }, async (t) => {
  covers(t, "os-sandbox.gitWorktreeCommits:per-agent");
  const h = await run(t, [COMMIT], { options: { "os-sandbox": { sandbox: "os-required", gitWorktreeCommits: false } }, agentOptions: { lead: { "os-sandbox": { gitWorktreeCommits: true } } } });
  const repo = await worktreeEnvironment(t, h.folder);
  await h.send("Commit.");
  assert.match(resultsOf(h)[0], /committed/);
  assert.equal(repo.count("task"), 2);
});
