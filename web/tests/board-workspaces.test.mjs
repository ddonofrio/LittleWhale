// A Kanban board's workspaces, with real git in temporary folders: a directory made ready (initialized, refused,
// given rules), a ticket's branch and worktree opened and closed, fast-forwards, the merger's folder, a branch's
// state, and the authorship of commits. Git reads no configuration of the machine's: the tests set
// GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM, and give identities through the environment.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEFAULT_BRANCH, LITTLEWHALE, TRAILER, branchName, runGit, workspaces } from "../board-workspaces.mjs";

const PERSON = { name: "Pat Person", email: "pat@example.com" };
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: PERSON.name,
  GIT_AUTHOR_EMAIL: PERSON.email,
  GIT_COMMITTER_NAME: PERSON.name,
  GIT_COMMITTER_EMAIL: PERSON.email,
};
// The module's own git reads no configuration of the machine's either: its default runner sets the same.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

const RULES = [
  { path: "AGENTS.md", text: "# Rules\n\nOne change at a time.\n" },
  { path: "docs/DEVELOPMENT.md", text: "# How a change is made\n" },
];
const TICKET = { id: "T-1", title: "Add a login form" };

/** Run git as the person would, in a folder; its output trimmed. */
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" }).trim();

/** A temporary place: the person's directory and LittleWhale's home, removed after the test. */
async function place(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-workspaces-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const dir = join(root, "project");
  return { root, home, dir, ws: workspaces({ home, identity: PERSON }) };
}

/** A repository of the person's, with one commit and, unless told otherwise, an instruction file. */
async function personRepo(dir, { instructions = true } = {}) {
  await mkdir(dir, { recursive: true });
  sh(dir, "init", "--quiet", "--initial-branch=trunk");
  await writeFile(join(dir, "app.txt"), "one\n");
  if (instructions) await writeFile(join(dir, "CLAUDE.md"), "# Mine\n");
  sh(dir, "add", "--all");
  sh(dir, "commit", "--quiet", "-m", "First");
}

/** Commit a file on the branch a worktree has checked out. */
async function commitIn(folder, file, text) {
  await writeFile(join(folder, file), text);
  sh(folder, "add", "--", file);
  sh(folder, "commit", "--quiet", "-m", `Change ${file}`);
}

test("a missing directory becomes a repository whose first commit is the rules, by LittleWhale", async (t) => {
  const { dir, ws } = await place(t);
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.deepEqual(answer, { base: DEFAULT_BRANCH, created: ["AGENTS.md", "docs/DEVELOPMENT.md"], initialized: true, note: null });
  assert.equal(sh(dir, "branch", "--show-current"), DEFAULT_BRANCH);
  assert.equal(sh(dir, "log", "--format=%an <%ae>|%cn|%s"), "LittleWhale <agent@littlewhale.invalid>|LittleWhale|Add the project's working rules");
  assert.equal(await readFile(join(dir, "docs/DEVELOPMENT.md"), "utf8"), RULES[1].text);
  assert.equal(sh(dir, "status", "--porcelain"), "");
});

test("a repository the board made and left without a commit, as a crash between git init and the rules leaves it, still gets the rules as its first commit", async (t) => {
  const { dir, ws } = await place(t);
  // As after a crash: git init done, one rules file written, the other not yet; .littlewhale/ there too.
  await mkdir(dir, { recursive: true });
  sh(dir, "init", "--quiet", `--initial-branch=${DEFAULT_BRANCH}`);
  await writeFile(join(dir, "AGENTS.md"), RULES[0].text);
  await mkdir(join(dir, ".littlewhale"), { recursive: true });
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.deepEqual(answer.created, ["AGENTS.md", "docs/DEVELOPMENT.md"]);
  assert.equal(answer.note, null);
  assert.equal(sh(dir, "log", "--format=%s"), "Add the project's working rules", "the rules are the only, first commit");
  assert.equal(sh(dir, "status", "--porcelain"), "");
  // A repository with no commit and a file of the person's is not the board's: it starts with an empty commit.
  const other = join(dir, "..", "other");
  await mkdir(other);
  sh(other, "init", "--quiet", `--initial-branch=${DEFAULT_BRANCH}`);
  await writeFile(join(other, "notes.txt"), "mine\n");
  await ws.prepare(other, { rules: RULES });
  assert.equal(sh(other, "log", "--reverse", "--format=%s").split("\n")[0], "Start the repository");
});

test("LittleWhale's own folder in a directory, .littlewhale, is left out of git's view, once, worktrees included", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  await ws.prepare(dir, { rules: RULES });
  await ws.prepare(dir, { rules: RULES });
  const exclude = await readFile(join(dir, ".git", "info", "exclude"), "utf8");
  assert.equal(exclude.split("\n").filter((line) => line === ".littlewhale/").length, 1);
  await mkdir(join(dir, ".littlewhale", "tmp"), { recursive: true });
  await writeFile(join(dir, ".littlewhale", "tmp", "x"), "x");
  assert.equal(sh(dir, "status", "--porcelain"), "");
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET });
  await mkdir(join(opened.folder, ".littlewhale", "home"), { recursive: true });
  await writeFile(join(opened.folder, ".littlewhale", "home", "y"), "y");
  assert.equal(sh(opened.folder, "status", "--porcelain"), "");
});

test("the person's identity is git's: its author variables first, then its configuration", async (t) => {
  const { home } = await place(t);
  const before = [process.env.GIT_AUTHOR_NAME, process.env.GIT_AUTHOR_EMAIL];
  t.after(() => {
    for (const [name, value] of [["GIT_AUTHOR_NAME", before[0]], ["GIT_AUTHOR_EMAIL", before[1]]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
  process.env.GIT_AUTHOR_NAME = "Env Person";
  process.env.GIT_AUTHOR_EMAIL = "env@example.com";
  const answer = await workspaces({ home }).authorFor("human");
  assert.deepEqual([answer.author, answer.trailer], [{ name: "Env Person", email: "env@example.com" }, TRAILER]);
});

test("an empty directory becomes a repository, and with no rules gets one empty commit", async (t) => {
  const { dir, ws } = await place(t);
  await mkdir(dir);
  assert.deepEqual(await ws.prepare(dir, { rules: [] }), { base: DEFAULT_BRANCH, created: [], initialized: true, note: null });
  assert.equal(sh(dir, "rev-list", "--count", "HEAD"), "1");
});

test("a directory with files and no repository is refused and left as it was", async (t) => {
  const { dir, ws } = await place(t);
  await mkdir(dir);
  await writeFile(join(dir, "notes.txt"), "mine\n");
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.match(answer.refusal, /holds files and is not a git repository/);
  assert.deepEqual(await readdir(dir), ["notes.txt"]);
});

test("a folder inside another repository is refused with the repository's name", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  await mkdir(join(dir, "sub"));
  await writeFile(join(dir, "sub", "x.txt"), "x\n");
  const answer = await ws.prepare(join(dir, "sub"), { rules: RULES });
  assert.match(answer.refusal, /is inside the repository/);
  assert.ok(answer.refusal.includes(dir));
});

test("a repository with no instruction file gets the rules as one commit, keeping what the person staged", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir, { instructions: false });
  await writeFile(join(dir, "staged.txt"), "staged\n");
  sh(dir, "add", "--", "staged.txt");
  const before = sh(dir, "rev-parse", "HEAD");
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.deepEqual(answer, { base: "trunk", created: ["AGENTS.md", "docs/DEVELOPMENT.md"], initialized: false, note: null });
  assert.equal(sh(dir, "rev-parse", "HEAD~1"), before);
  assert.equal(sh(dir, "show", "--name-only", "--format=%an", "HEAD"), "LittleWhale\n\nAGENTS.md\ndocs/DEVELOPMENT.md");
  assert.equal(sh(dir, "status", "--porcelain"), "A  staged.txt");
  // Called again: the instruction file is there now, and nothing more is written.
  assert.deepEqual(await ws.prepare(dir, { rules: RULES }), { base: "trunk", created: [], initialized: false, note: null });
  assert.equal(sh(dir, "rev-list", "--count", "HEAD"), "2");
});

test("a repository that has its instruction file is left alone", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  assert.deepEqual(await ws.prepare(dir, { rules: RULES }), { base: "trunk", created: [], initialized: false, note: null });
  assert.equal(sh(dir, "rev-list", "--count", "HEAD"), "1");
  assert.equal(existsSync(join(dir, "AGENTS.md")), false);
});

test("uncommitted changes to a rules path mean nothing is written, and the answer says so", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir, { instructions: false });
  await mkdir(join(dir, "docs"));
  await writeFile(join(dir, "docs/DEVELOPMENT.md"), "draft\n");
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.deepEqual(answer.created, []);
  assert.match(answer.note, /Nothing was written: docs\/DEVELOPMENT\.md has uncommitted changes/);
  assert.equal(existsSync(join(dir, "AGENTS.md")), false);
  assert.equal(await readFile(join(dir, "docs/DEVELOPMENT.md"), "utf8"), "draft\n");
  assert.equal(sh(dir, "rev-list", "--count", "HEAD"), "1");
});

test("a committed file at a rules path is kept, and only the missing ones are written", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir, { instructions: false });
  await mkdir(join(dir, "docs"));
  await commitIn(dir, "docs/DEVELOPMENT.md", "theirs\n");
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.deepEqual(answer.created, ["AGENTS.md"]);
  assert.match(answer.note, /docs\/DEVELOPMENT\.md was kept as it is/);
  assert.equal(await readFile(join(dir, "docs/DEVELOPMENT.md"), "utf8"), "theirs\n");
});

test("a repository with a detached HEAD is refused", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "checkout", "--quiet", "--detach");
  assert.match((await ws.prepare(dir, { rules: RULES })).refusal, /has no branch checked out/);
});

test("a rules path outside the directory is refused", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir, { instructions: false });
  assert.match((await ws.prepare(dir, { rules: [{ path: "../escape.md", text: "x" }] })).refusal, /cannot be written/);
  assert.match((await ws.prepare(dir, { rules: [{ path: ".git/hooks/pre-commit", text: "x" }] })).refusal, /cannot be written/);
});

test("names are made by code: a bounded branch valid for git, and a work folder in LittleWhale's home", async (t) => {
  const { home, ws } = await place(t);
  const title = "$(touch pwned); rm -rf / --force `id` ..lock ~^:?*[\\ @{x} " + "very long ".repeat(30);
  const name = branchName({ id: "T-12", title });
  assert.match(name, /^kanban\/T-12-[a-z0-9-]+$/);
  assert.ok(name.length <= 100);
  execFileSync("git", ["check-ref-format", "--branch", name], { env: ENV });
  assert.equal(branchName({ id: "T-3", title: "!!!" }), "kanban/T-3-change");
  assert.equal(ws.workFolder("dev", "T-12"), join(home, "boards", "dev", "work", "T-12"));
  assert.throws(() => ws.workFolder("..", "T-1"), /not a valid id/);
  assert.throws(() => ws.workFolder("dev", "-rf"), /not a valid id/);
  assert.throws(() => branchName({ id: "../x", title: "y" }), /not a valid id/);
});

test("open makes the ticket's branch from the base and a worktree on it, and gives the same one again", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const first = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.deepEqual(first, { branch: "kanban/T-1-add-a-login-form", folder: ws.workFolder("dev", "T-1") });
  assert.equal(sh(first.folder, "branch", "--show-current"), first.branch);
  assert.equal(sh(dir, "rev-parse", first.branch), sh(dir, "rev-parse", "trunk"));
  assert.equal(await readFile(join(first.folder, "app.txt"), "utf8"), "one\n");
  await commitIn(first.folder, "work.txt", "work\n");
  assert.deepEqual(await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null }), first);
  assert.equal(await readFile(join(first.folder, "work.txt"), "utf8"), "work\n");
});

test("open cuts a task's branch from its parent's", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const story = await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: "Story" }, parentBranch: null });
  await commitIn(story.folder, "story.txt", "s\n");
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-2", title: "Task" }, parentBranch: story.branch });
  assert.equal(await readFile(join(task.folder, "story.txt"), "utf8"), "s\n");
  assert.match((await ws.open(dir, { boardId: "dev", ticket: { id: "T-3", title: "Other" }, parentBranch: "nope" })).error, /The branch nope to start kanban\/T-3-other from does not exist/);
});

test("branch makes a story's branch from the base with no worktree, gives the same one again, and keeps its commits", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const story = await ws.branch(dir, { ticket: { id: "T-1", title: "Story" }, parentBranch: null });
  assert.deepEqual(story, { branch: "kanban/T-1-story" });
  assert.equal(sh(dir, "rev-parse", story.branch), sh(dir, "rev-parse", "trunk"));
  assert.equal(sh(dir, "branch", "--show-current"), "trunk");
  assert.equal(sh(dir, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 1);
  // A task is cut from it, its work fast-forwards into it, and the story's branch is then not moved back.
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-2", title: "Task" }, parentBranch: story.branch });
  await commitIn(task.folder, "task.txt", "t\n");
  assert.equal((await ws.fastForward(dir, { branch: task.branch, into: story.branch })).merged, true);
  assert.deepEqual(await ws.branch(dir, { ticket: { id: "T-1", title: "Story", branch: story.branch }, parentBranch: null }), story);
  assert.equal(sh(dir, "rev-parse", story.branch), sh(dir, "rev-parse", task.branch));
  assert.match((await ws.branch(dir, { ticket: { id: "T-3", title: "Other" }, parentBranch: "nope" })).error, /The branch nope to start kanban\/T-3-other from does not exist/);
  assert.match((await ws.branch(dir, { ticket: null })).error, /A ticket is needed/);
});

test("a branch that another worktree has checked out is an error with a sentence", async (t) => {
  const { root, dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "kanban/T-1-add-a-login-form");
  sh(dir, "worktree", "add", "--quiet", join(root, "elsewhere"), "kanban/T-1-add-a-login-form");
  const answer = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.match(answer.error, /The branch kanban\/T-1-add-a-login-form is checked out in .*elsewhere; a branch can be worked on in one folder only/);
});

test("after a crash between the branch and the worktree, open makes the worktree on the branch", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await commitIn(opened.folder, "work.txt", "work\n");
  // The worktree's folder is gone, as after a crash or a person's rm; the branch and git's record remain.
  await rm(opened.folder, { recursive: true, force: true });
  const again = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.deepEqual(again, opened);
  assert.equal(await readFile(join(again.folder, "work.txt"), "utf8"), "work\n");
  // And with the branch alone, never a worktree.
  sh(dir, "branch", "kanban/T-9-later");
  const later = await ws.open(dir, { boardId: "dev", ticket: { id: "T-9", title: "Later" }, parentBranch: null });
  assert.equal(sh(later.folder, "branch", "--show-current"), "kanban/T-9-later");
});

test("a title full of shell and git metacharacters runs nothing and makes a valid branch", async (t) => {
  const { root, dir, ws } = await place(t);
  await personRepo(dir);
  const ticket = { id: "T-4", title: "$(touch pwned) `touch pwned2`; --exec=touch -- ../../x ..lock ~^:?*[\\" };
  const opened = await ws.open(dir, { boardId: "dev", ticket, parentBranch: null });
  assert.match(opened.branch, /^kanban\/T-4-[a-z0-9-]+$/);
  assert.equal(sh(opened.folder, "branch", "--show-current"), opened.branch);
  for (const where of [root, dir, opened.folder, process.cwd()]) {
    assert.equal(existsSync(join(where, "pwned")), false);
    assert.equal(existsSync(join(where, "pwned2")), false);
  }
});

test("close commits work left uncommitted, removes the worktree, and keeps the branch", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await writeFile(join(opened.folder, "app.txt"), "two\n");
  await writeFile(join(opened.folder, "new.txt"), "new\n");
  const author = await ws.authorFor("human");
  const answer = await ws.close(dir, { boardId: "dev", ticketId: "T-1", actor: "Developer", author });
  assert.equal(answer.removed, true);
  assert.equal(answer.branch, opened.branch);
  assert.deepEqual(answer.deleted, []);
  assert.match(answer.committed, /^[0-9a-f]{40}$/);
  assert.equal(existsSync(opened.folder), false);
  assert.equal(sh(dir, "log", "-1", "--format=%an|%s", opened.branch), `${PERSON.name}|Work left uncommitted by Developer`);
  assert.ok(sh(dir, "log", "-1", "--format=%B", opened.branch).includes(TRAILER));
  assert.equal(sh(dir, "show", `${opened.branch}:new.txt`), "new");
  assert.equal(sh(dir, "show", `${opened.branch}:app.txt`), "two");
  // Called again: nothing to remove, no error.
  assert.deepEqual(await ws.close(dir, { boardId: "dev", ticketId: "T-1" }), { removed: false, committed: null, branch: null, deleted: [] });
});

test("close with keepBranch false deletes the ticket's own branch only", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await commitIn(opened.folder, "work.txt", "work\n");
  const answer = await ws.close(dir, { boardId: "dev", ticketId: "T-1", keepBranch: false });
  assert.deepEqual(answer.deleted, [opened.branch]);
  assert.equal(sh(dir, "branch", "--list", "kanban/*"), "");
  // A merger's worktree is on a branch that is not its ticket's: that branch is never deleted.
  sh(dir, "branch", "story");
  await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-5", into: "story" });
  const merged = await ws.close(dir, { boardId: "dev", ticketId: "T-5", keepBranch: false });
  assert.equal(merged.removed, true);
  assert.deepEqual(merged.deleted, []);
  assert.equal(sh(dir, "branch", "--list", "story"), "story");
});

test("sweep removes the worktrees of tickets that are no longer open, committing what they left", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const open = await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: "Open" }, parentBranch: null });
  const gone = await ws.open(dir, { boardId: "dev", ticket: { id: "T-2", title: "Gone" }, parentBranch: null });
  const other = await ws.open(dir, { boardId: "other", ticket: { id: "T-2", title: "Gone" }, parentBranch: "trunk" }).catch((error) => error);
  assert.match(other.error, /checked out in/);
  await writeFile(join(gone.folder, "left.txt"), "left\n");
  const answer = await ws.sweep(dir, { boardId: "dev", openTickets: ["T-1"], authorOf: () => ws.authorFor("architect") });
  assert.deepEqual(answer, { closed: ["T-2"], errors: [] });
  assert.equal(existsSync(open.folder), true);
  assert.equal(existsSync(gone.folder), false);
  assert.equal(sh(dir, "show", `${gone.branch}:left.txt`), "left");
  assert.equal(sh(dir, "log", "-1", "--format=%an|%s", gone.branch), "LittleWhale|Work left uncommitted by a run that did not finish");
});

test("a fast-forward into the checked-out branch happens in the directory's working tree", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await commitIn(opened.folder, "app.txt", "two\n");
  await writeFile(join(dir, "scratch.txt"), "mine\n");
  const head = sh(dir, "rev-parse", opened.branch);
  assert.deepEqual(await ws.fastForward(dir, { branch: opened.branch, into: "trunk" }), { merged: true, head });
  assert.equal(sh(dir, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(join(dir, "app.txt"), "utf8"), "two\n");
  assert.equal(await readFile(join(dir, "scratch.txt"), "utf8"), "mine\n");
  // Called again: already in, nothing changes.
  assert.deepEqual(await ws.fastForward(dir, { branch: opened.branch, into: "trunk" }), { merged: true, head });
});

test("uncommitted changes to files the merge would touch refuse the fast-forward and change nothing", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await commitIn(opened.folder, "app.txt", "two\n");
  await writeFile(join(dir, "app.txt"), "edited by the person\n");
  const before = sh(dir, "rev-parse", "trunk");
  const answer = await ws.fastForward(dir, { branch: opened.branch, into: "trunk" });
  assert.equal(answer.merged, false);
  assert.match(answer.reason, /has uncommitted changes to app\.txt that the merge of kanban\/T-1-add-a-login-form would touch/);
  assert.equal(answer.dirty, true, "the caller tells this refusal from a merge that needs a merger");
  assert.equal(sh(dir, "rev-parse", "trunk"), before);
  assert.equal(await readFile(join(dir, "app.txt"), "utf8"), "edited by the person\n");
});

test("a fast-forward into a branch nobody has checked out moves it, and a diverged one is left", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const story = await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: "Story" }, parentBranch: null });
  await ws.close(dir, { boardId: "dev", ticketId: "T-1" });
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-2", title: "Task" }, parentBranch: story.branch });
  await commitIn(task.folder, "task.txt", "t\n");
  const head = sh(dir, "rev-parse", task.branch);
  assert.deepEqual(await ws.fastForward(dir, { branch: task.branch, into: story.branch }), { merged: true, head });
  assert.equal(sh(dir, "rev-parse", story.branch), head);
  // Diverged: trunk moves on, the task's branch cannot be fast-forwarded into it.
  await commitIn(dir, "other.txt", "o\n");
  const trunk = sh(dir, "rev-parse", "trunk");
  const answer = await ws.fastForward(dir, { branch: task.branch, into: "trunk" });
  assert.equal(answer.merged, false);
  assert.match(answer.reason, /trunk has commits that kanban\/T-2-task does not have/);
  assert.equal(sh(dir, "rev-parse", "trunk"), trunk);
  assert.match((await ws.fastForward(dir, { branch: "missing", into: "trunk" })).reason, /The branch missing does not exist/);
});

test("the merger works in the directory for its checked-out branch, else in a worktree on the branch", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  assert.deepEqual(await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-7", into: "trunk" }), { folder: dir, branch: "trunk", worktree: false });
  sh(dir, "branch", "story");
  const folder = ws.workFolder("dev", "T-7");
  assert.deepEqual(await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-7", into: "story" }), { folder, branch: "story", worktree: true });
  assert.equal(sh(folder, "branch", "--show-current"), "story");
  assert.deepEqual(await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-7", into: "story" }), { folder, branch: "story", worktree: true });
  assert.match((await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-8", into: "story" })).error, /story is checked out in .*T-7/);
});

test("the merger works in the worktree that holds the receiving branch when the caller names it as the holder", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "story");
  // The task T-7's worktree has the branch checked out; the merge of its sub-task T-8 goes into it there.
  const holder = ws.workFolder("dev", "T-7");
  await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-7", into: "story" });
  assert.deepEqual(await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-8", into: "story", holder }), { folder: holder, branch: "story", worktree: true });
  assert.match((await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-8", into: "story", holder: ws.workFolder("dev", "T-9") })).error, /story is checked out in .*T-7/);
});

test("state tells whether a branch is merged, how far ahead and behind, and the files it changes", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.deepEqual(await ws.state(dir, { branch: opened.branch, into: "trunk" }), { merged: true, ahead: 0, behind: 0, files: [] });
  await commitIn(opened.folder, "a.txt", "a\n");
  await commitIn(opened.folder, "b.txt", "b\n");
  await commitIn(dir, "c.txt", "c\n");
  assert.deepEqual(await ws.state(dir, { branch: opened.branch, into: "trunk" }), { merged: false, ahead: 2, behind: 1, files: ["a.txt", "b.txt"] });
  assert.match((await ws.state(dir, { branch: "nope", into: "trunk" })).error, /The branch nope does not exist/);
});

test("authorship: the person with LittleWhale's trailer for a person's story, LittleWhale alone for a team's", async (t) => {
  const { root, home } = await place(t);
  const ws = workspaces({ home, identity: PERSON });
  const person = await ws.authorFor({ id: "human", kind: "human" });
  assert.deepEqual(person.author, PERSON);
  assert.equal(person.trailer, "Co-authored-by: LittleWhale <agent@littlewhale.invalid>");
  assert.deepEqual(person.env, { GIT_AUTHOR_NAME: PERSON.name, GIT_AUTHOR_EMAIL: PERSON.email, GIT_COMMITTER_NAME: LITTLEWHALE.name, GIT_COMMITTER_EMAIL: LITTLEWHALE.email });
  const team = await ws.authorFor("architect");
  assert.deepEqual(team, { author: LITTLEWHALE, trailer: "", env: { GIT_AUTHOR_NAME: "LittleWhale", GIT_AUTHOR_EMAIL: "agent@littlewhale.invalid", GIT_COMMITTER_NAME: "LittleWhale", GIT_COMMITTER_EMAIL: "agent@littlewhale.invalid" }, note: null });
  // With no identity configured, LittleWhale is the author and the answer says why.
  const nobody = await workspaces({ home, identity: async () => null }).authorFor("human", { folder: root });
  assert.deepEqual(nobody.author, LITTLEWHALE);
  assert.match(nobody.note, /No git identity/);
  // The default reads the person's own git configuration.
  const repo = join(root, "configured");
  await personRepo(repo);
  sh(repo, "config", "user.name", "Local Name");
  sh(repo, "config", "user.email", "local@example.com");
  assert.deepEqual((await workspaces({ home }).authorFor("human", { folder: repo })).author, { name: "Local Name", email: "local@example.com" });
});

test("every git command runs without a shell, ignores the machine's configuration and the repository's hooks", async (t) => {
  const { dir, home } = await place(t);
  await personRepo(dir);
  const calls = [];
  const real = workspaces({ home });
  const ws = workspaces({
    home,
    identity: PERSON,
    run: (args, options) => {
      calls.push({ args, options });
      return real.run(args, options);
    },
  });
  // A hook the person has would run outside every sandbox: the server's commands run none.
  await writeFile(join(dir, ".git", "hooks", "post-checkout"), "#!/bin/sh\ntouch \"$PWD/hooked\"\n", { mode: 0o755 });
  const opened = await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: "a; b" }, parentBranch: null });
  assert.equal(existsSync(join(opened.folder, "hooked")), false);
  await writeFile(join(opened.folder, "x.txt"), "x\n");
  await ws.close(dir, { boardId: "dev", ticketId: "T-1", actor: "QA", author: await ws.authorFor("qa") });
  assert.ok(calls.length > 0);
  for (const { args, options } of calls) {
    assert.ok(Array.isArray(args));
    assert.equal(options.env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(options.env.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(options.env.GIT_TERMINAL_PROMPT, "0");
    assert.ok(args.includes("core.hooksPath=/dev/null"));
    assert.ok(options.timeout > 0);
    assert.ok(!args.some((arg) => /^(reset|rebase|filter-branch|push)$/.test(arg)), args.join(" "));
  }
});

/** Run git as the person would, expecting it to fail (a merge that stops on a conflict). */
const shFails = (cwd, ...args) => assert.throws(() => execFileSync("git", args, { cwd, env: ENV, stdio: "pipe" }));

test("a worktree whose merge stopped on conflicts is left in place by close and sweep, nothing committed", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "story");
  const merger = await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-5", into: "story" });
  await commitIn(merger.folder, "app.txt", "story's\n");
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-6", title: "Task" }, parentBranch: "trunk" });
  await commitIn(task.folder, "app.txt", "task's\n");
  shFails(merger.folder, "merge", "--no-edit", task.branch);
  const story = sh(dir, "rev-parse", "story");
  const author = await ws.authorFor("merger");
  const closed = await ws.close(dir, { boardId: "dev", ticketId: "T-5", actor: "Merger", author });
  assert.match(closed.error, /in the middle of a merge/);
  const swept = await ws.sweep(dir, { boardId: "dev", openTickets: [], authorOf: () => author });
  assert.deepEqual(swept.closed, ["T-6"]);
  assert.equal(swept.errors.length, 1);
  assert.equal(swept.errors[0].ticketId, "T-5");
  assert.match(swept.errors[0].error, /in the middle of a merge/);
  assert.equal(sh(dir, "rev-parse", "story"), story);
  assert.equal(existsSync(merger.folder), true);
  assert.match(await readFile(join(merger.folder, "app.txt"), "utf8"), /<<<<<<</);
});

test("prepare commits rules files that an interrupted prepare left uncommitted", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir, { instructions: false });
  // As after a crash: one file written and left untracked, the other written and staged, nothing committed.
  await writeFile(join(dir, "AGENTS.md"), RULES[0].text);
  await mkdir(join(dir, "docs"));
  await writeFile(join(dir, "docs/DEVELOPMENT.md"), RULES[1].text);
  sh(dir, "add", "--", "docs/DEVELOPMENT.md");
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.deepEqual(answer, { base: "trunk", created: ["AGENTS.md", "docs/DEVELOPMENT.md"], initialized: false, note: null });
  assert.equal(sh(dir, "show", "--name-only", "--format=%an", "HEAD"), "LittleWhale\n\nAGENTS.md\ndocs/DEVELOPMENT.md");
  assert.equal(sh(dir, "status", "--porcelain"), "");
});

test("an instruction file of the person's that is not committed is left alone, and the answer says so", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir, { instructions: false });
  await writeFile(join(dir, "CLAUDE.md"), "# Mine, not committed\n");
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.deepEqual(answer.created, []);
  assert.match(answer.note, /CLAUDE\.md is in .* but not committed/);
  assert.equal(existsSync(join(dir, "AGENTS.md")), false);
  // An AGENTS.md that differs from the template is the person's change: nothing is written.
  await rm(join(dir, "CLAUDE.md"));
  await writeFile(join(dir, "AGENTS.md"), "# Half\n");
  assert.match((await ws.prepare(dir, { rules: RULES })).note, /Nothing was written: AGENTS\.md has uncommitted changes/);
  assert.equal(sh(dir, "rev-list", "--count", "HEAD"), "1");
});

test("rules paths with glob characters are taken literally", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir, { instructions: false });
  await mkdir(join(dir, "docs"));
  await writeFile(join(dir, "docs/a.md"), "the person's draft\n");
  const answer = await ws.prepare(dir, { rules: [RULES[0], { path: "docs/[a].md", text: "glob\n" }] });
  assert.deepEqual(answer, { base: "trunk", created: ["AGENTS.md", "docs/[a].md"], initialized: false, note: null });
  assert.equal(sh(dir, "status", "--porcelain"), "?? docs/a.md");
});

test("the person's own linked worktree whose folder is missing keeps its record", async (t) => {
  const { root, dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "usb");
  sh(dir, "worktree", "add", "--quiet", join(root, "usb-disk"), "usb");
  await rm(join(root, "usb-disk"), { recursive: true, force: true });
  await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await ws.close(dir, { boardId: "dev", ticketId: "T-1" });
  assert.ok(sh(dir, "worktree", "list", "--porcelain").includes(join(root, "usb-disk")));
});

test("two opens of one ticket at once, through a symlink and two instances, give one worktree", async (t) => {
  const { root, home, dir, ws } = await place(t);
  await personRepo(dir);
  await symlink(dir, join(root, "link"));
  const other = workspaces({ home, identity: PERSON });
  const [a, b] = await Promise.all([ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null }), other.open(join(root, "link"), { boardId: "dev", ticket: TICKET, parentBranch: null })]);
  assert.deepEqual(a, b);
  assert.equal(a.error, undefined);
  assert.equal(sh(dir, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 2);
});

test("a dirty worktree is closed only with an author, and sweep takes each ticket's author", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await writeFile(join(opened.folder, "left.txt"), "left\n");
  assert.match((await ws.close(dir, { boardId: "dev", ticketId: "T-1" })).error, /no author was given/);
  assert.equal(existsSync(join(opened.folder, "left.txt")), true);
  const swept = await ws.sweep(dir, { boardId: "dev", openTickets: [], authorOf: (id) => (id === "T-1" ? ws.authorFor("human") : null) });
  assert.deepEqual(swept, { closed: ["T-1"], errors: [] });
  assert.equal(sh(dir, "log", "-1", "--format=%an", opened.branch), PERSON.name);
  assert.ok(sh(dir, "log", "-1", "--format=%B", opened.branch).includes(TRAILER));
});

test("a dirty worktree on a detached HEAD is left in place", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  sh(opened.folder, "checkout", "--quiet", "--detach");
  await writeFile(join(opened.folder, "left.txt"), "left\n");
  const answer = await ws.close(dir, { boardId: "dev", ticketId: "T-1", author: await ws.authorFor("dev") });
  assert.match(answer.error, /detached HEAD; it was left in place/);
  assert.equal(await readFile(join(opened.folder, "left.txt"), "utf8"), "left\n");
});

test("keepBranch false keeps a ticket's branch that the person's directory has checked out", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await ws.close(dir, { boardId: "dev", ticketId: "T-1" });
  sh(dir, "checkout", "--quiet", opened.branch);
  assert.deepEqual((await ws.close(dir, { boardId: "dev", ticketId: "T-1", keepBranch: false })).deleted, []);
  assert.equal(sh(dir, "branch", "--show-current"), opened.branch);
});

test("a fast-forward into an unchecked-out branch that moves meanwhile changes nothing", async (t) => {
  const { root, dir, home } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "story");
  sh(dir, "branch", "task");
  sh(dir, "worktree", "add", "--quiet", join(root, "task"), "task");
  await commitIn(join(root, "task"), "t.txt", "t\n");
  sh(dir, "worktree", "remove", join(root, "task"));
  let moved = null;
  const ws = workspaces({
    home,
    identity: PERSON,
    run: (args, options) => {
      if (!moved && args.includes("update-ref") && args.includes("refs/heads/story")) {
        // Someone commits on story between the check and the move.
        const tree = sh(dir, "rev-parse", "story^{tree}");
        moved = sh(dir, "commit-tree", tree, "-p", "story", "-m", "Meanwhile");
        sh(dir, "update-ref", "refs/heads/story", moved);
      }
      return runGit(args, options);
    },
  });
  const answer = await ws.fastForward(dir, { branch: "task", into: "story" });
  assert.equal(answer.merged, false);
  assert.match(answer.reason, /update-ref/);
  assert.equal(sh(dir, "rev-parse", "story"), moved);
});

test("a staged rename of a file the merge changes refuses the fast-forward", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await commitIn(opened.folder, "app.txt", "two\n");
  sh(dir, "mv", "app.txt", "renamed.txt");
  const answer = await ws.fastForward(dir, { branch: opened.branch, into: "trunk" });
  assert.equal(answer.merged, false);
  assert.match(answer.reason, /uncommitted changes to .*app\.txt/);
});

test("a fast-forward into a branch a board's work folder has checked out waits unless told the run there stopped", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "story");
  const merger = await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-5", into: "story" });
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-6", title: "Task" }, parentBranch: "story" });
  await commitIn(task.folder, "t.txt", "t\n");
  const before = sh(dir, "rev-parse", "story");
  const waiting = await ws.fastForward(dir, { branch: task.branch, into: "story" });
  assert.equal(waiting.merged, false);
  assert.match(waiting.reason, /a board's work folder/);
  assert.equal(sh(dir, "rev-parse", "story"), before);
  const head = sh(dir, "rev-parse", task.branch);
  assert.deepEqual(await ws.fastForward(dir, { branch: task.branch, into: "story", allowWorktree: true }), { merged: true, head });
  assert.equal(await readFile(join(merger.folder, "t.txt"), "utf8"), "t\n");
});

test("a folder inside the repository is refused by every function, not only prepare", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  await mkdir(join(dir, "sub"));
  const sub = join(dir, "sub");
  assert.match((await ws.open(sub, { boardId: "dev", ticket: TICKET, parentBranch: null })).error, /is inside the repository/);
  assert.match((await ws.mergeFolder(sub, { boardId: "dev", ticketId: "T-7", into: "trunk" })).error, /is inside the repository/);
  assert.match((await ws.fastForward(sub, { branch: "trunk", into: "trunk" })).reason, /is inside the repository/);
});

test("a ticket that is missing or has a title that is not text is an error with a sentence", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  assert.match((await ws.open(dir, { boardId: "dev", ticket: null, parentBranch: null })).error, /A ticket is needed/);
  assert.match((await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: { x: 1 } }, parentBranch: null })).error, /title .* is not text/);
  assert.throws(() => branchName({ id: "T-1", title: 7 }), /is not text/);
});

test("the runner stops a git command at its timeout, and a timeout names the lock git may leave", async (t) => {
  const { root, dir, home } = await place(t);
  await personRepo(dir);
  const result = await runGit(["hash-object", "--stdin"], { cwd: root, env: ENV, timeout: 200 });
  assert.equal(result.code, null);
  assert.match(result.stderr, /timed out after 200 ms/);
  const ws = workspaces({ home, identity: PERSON, run: (args, options) => (args.includes("update-ref") ? Promise.resolve({ code: null, stdout: "", stderr: "timed out after 1 ms" }) : runGit(args, options)) });
  const answer = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.match(answer.error, /timed out.*lock file/);
});
