// A Kanban board's workspaces, with real git in temporary folders: a directory made ready (initialized, refused,
// given rules), a ticket's branch and worktree opened and closed, fast-forwards, the merger's folder, a branch's
// state, and the authorship of commits. Git reads no configuration of the machine's: the tests set
// GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM, and give identities through the environment. Nor does it look for a
// repository above the temporary folder, which may lie inside one (a board's work folder): GIT_CEILING_DIRECTORIES.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { COUNTED_FILES, DEFAULT_BRANCH, GIT_MISSING, SETUP_TIMEOUT, TRAILER, branchName, runGit, workspaces } from "../board-workspaces.mjs";
import { LITTLEWHALE } from "../git-identity.mjs";

const PERSON = { name: "Pat Person", email: "pat@example.com" };
// Every test's folders lie below the temporary folder; git looks no higher for a repository.
const CEILING = realpathSync(tmpdir());
const ENV = {
  ...process.env,
  GIT_CEILING_DIRECTORIES: CEILING,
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
/** Run git as the person would, where it must fail. */
const shFails = (cwd, ...args) => assert.throws(() => execFileSync("git", args, { cwd, env: ENV, stdio: "pipe" }));

/** The module's git, which passes none of the process's GIT_ variables, with the ceiling given as the tests' own. */
const ceiled = (args, options) => runGit(args, { ...options, env: { ...options.env, GIT_CEILING_DIRECTORIES: CEILING } });

/** A temporary place: the person's directory and LittleWhale's home, removed after the test. */
async function place(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-workspaces-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const dir = join(root, "project");
  return { root, home, dir, ws: workspaces({ run: ceiled, home, identity: PERSON }) };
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
});

test("a repository whose files are in no commit is asked about, after a stop as before one", async (t) => {
  const { dir, ws } = await place(t);
  // As a stop between git init and the first commit leaves it, or as a person who ran git init leaves it.
  await mkdir(dir);
  await writeFile(join(dir, "notes.txt"), "mine\n");
  sh(dir, "init", "--quiet", `--initial-branch=${DEFAULT_BRANCH}`);
  assert.deepEqual(await ws.inspect(dir, { rules: RULES }), { kind: "files", count: 1, entries: ["notes.txt"] });
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.match(answer.refusal, /holds files that are in no commit/);
  assert.equal(answer.ask, "make", "the next prepare without consent asks again");
  shFails(dir, "rev-parse", "--verify", "HEAD");
  assert.deepEqual((await readdir(dir)).sort(), [".git", "notes.txt"]);
  // Rules files of the template's text, all a stop in an empty folder leaves, are not the person's files.
  const begun = join(dir, "..", "begun");
  await mkdir(begun);
  sh(begun, "init", "--quiet", `--initial-branch=${DEFAULT_BRANCH}`);
  await writeFile(join(begun, "AGENTS.md"), RULES[0].text);
  assert.deepEqual(await ws.inspect(begun, { rules: RULES }), { kind: "repository" });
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
  // What a team moves out of the work into its temporary folder, as the board's tools tell it to, is not uncommitted.
  await writeFile(join(opened.folder, "download.bin"), "x");
  assert.equal((await ws.uncommitted(opened.folder)).count, 1);
  await mkdir(join(opened.folder, ".littlewhale", "tmp"), { recursive: true });
  execFileSync("mv", ["download.bin", join(".littlewhale", "tmp") + "/"], { cwd: opened.folder });
  assert.deepEqual(await ws.uncommitted(opened.folder), { files: [], count: 0, halfway: [] });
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
  // Consent changes nothing for a folder with nothing in it.
  const other = join(dir, "..", "other");
  await mkdir(other);
  await ws.prepare(other, { rules: [], make: true });
  assert.equal(sh(other, "log", "--format=%s"), "Start the repository");
});

test("without consent it is left as it was", async (t) => {
  const { dir, ws } = await place(t);
  await mkdir(dir);
  await writeFile(join(dir, "notes.txt"), "mine\n");
  const answer = await ws.prepare(dir, { rules: RULES });
  assert.match(answer.refusal, /holds files and is not a git repository/);
  assert.equal(answer.ask, "make", "the refusal carries what can be asked");
  assert.deepEqual(await readdir(dir), ["notes.txt"]);
});

test("a folder with files is inspected as files, with its count and names", async (t) => {
  const { dir, ws } = await place(t);
  await mkdir(join(dir, "src", "deep"), { recursive: true });
  for (let index = 0; index < 11; index++) await writeFile(join(dir, `f${String(index).padStart(2, "0")}.txt`), "x\n");
  await writeFile(join(dir, "src", "a.js"), "a\n");
  await writeFile(join(dir, "src", "deep", "b.js"), "b\n");
  // The engine's own folder is never committed, so it is neither counted nor named.
  await mkdir(join(dir, ".littlewhale", "tmp"), { recursive: true });
  await writeFile(join(dir, ".littlewhale", "tmp", "x"), "x");
  const answer = await ws.inspect(dir);
  assert.deepEqual(answer, { kind: "files", count: 13, entries: ["f00.txt", "f01.txt", "f02.txt", "f03.txt", "f04.txt", "f05.txt", "f06.txt", "f07.txt", "f08.txt", "f09.txt"] });
  assert.equal(existsSync(join(dir, ".git")), false, "inspecting changes nothing");
  // The names are in the order a person reads them, whatever order the file system gives.
  const named = join(dir, "..", "named");
  await mkdir(named);
  for (const name of ["c10.md", "c9.md", "B.md", "a.md"]) await writeFile(join(named, name), "x\n");
  assert.deepEqual((await ws.inspect(named)).entries, ["a.md", "B.md", "c9.md", "c10.md"]);
});

test("a folder with more files than are counted is said as more, and one it cannot read in part is counted as far as it can", async (t) => {
  const { root, dir, ws } = await place(t);
  await mkdir(join(dir, "many"), { recursive: true });
  for (let index = 0; index <= COUNTED_FILES; index++) await writeFile(join(dir, "many", `${index}`), "");
  assert.deepEqual(await ws.inspect(dir), { kind: "files", count: COUNTED_FILES, more: true, entries: ["many"] });
  if (process.getuid?.() === 0) return;
  const shut = join(root, "shut");
  await mkdir(join(shut, "closed"), { recursive: true });
  await writeFile(join(shut, "open.txt"), "x\n");
  await writeFile(join(shut, "closed", "hidden.txt"), "x\n");
  // Each mode is put back before the answer is checked, so the folder can be removed after a failure too.
  await chmod(join(shut, "closed"), 0);
  const inPart = await ws.inspect(shut);
  await chmod(join(shut, "closed"), 0o755);
  assert.deepEqual(inPart, { kind: "files", count: 1, entries: ["closed", "open.txt"] });
  await chmod(shut, 0);
  const notAtAll = await ws.inspect(shut);
  await chmod(shut, 0o755);
  assert.match(notAtAll.error, /cannot read .*shut/);
});

test("a folder that holds only the engine's folder is empty, and becomes a repository as an empty one does", async (t) => {
  const { dir, ws } = await place(t);
  await mkdir(join(dir, ".littlewhale", "tmp"), { recursive: true });
  await writeFile(join(dir, ".littlewhale", "tmp", "x"), "x");
  assert.deepEqual(await ws.inspect(dir), { kind: "empty" });
  assert.deepEqual(await ws.prepare(dir, { rules: RULES }), { base: DEFAULT_BRANCH, created: ["AGENTS.md", "docs/DEVELOPMENT.md"], initialized: true, note: null });
  assert.equal(sh(dir, "log", "--format=%s"), "Add the project's working rules");
});

test("a folder whose files a .gitignore all leaves out gets no commit of them, and rules it leaves out are said, not written", async (t) => {
  const { root, dir, ws } = await place(t);
  await mkdir(dir);
  await writeFile(join(dir, ".gitignore"), "*\n");
  await writeFile(join(dir, "secret.env"), "KEY=1\n");
  const answer = await ws.prepare(dir, { rules: RULES, make: true });
  assert.deepEqual(answer, { base: DEFAULT_BRANCH, created: [], initialized: true, note: "AGENTS.md, docs/DEVELOPMENT.md are left out by the project's .gitignore; the board did not write them." });
  assert.equal(sh(dir, "log", "--format=%s"), "Start the repository");
  assert.equal(existsSync(join(dir, "AGENTS.md")), false);
  assert.deepEqual(await ws.prepare(dir, { rules: RULES }), { ...answer, initialized: false }, "and so on every later call");
  // Without rules, the same folder gets one empty commit.
  const other = join(root, "other");
  await mkdir(other);
  await writeFile(join(other, ".gitignore"), "*\n");
  await writeFile(join(other, "secret.env"), "KEY=1\n");
  await ws.prepare(other, { rules: [], make: true });
  assert.equal(sh(other, "log", "--format=%s"), "Start the repository");
  assert.equal(sh(other, "ls-tree", "-r", "--name-only", "HEAD"), "");
});

test("every other kind of folder is inspected as what it is, and nothing is changed", async (t) => {
  const { root, dir, ws } = await place(t);
  assert.deepEqual(await ws.inspect(dir), { kind: "missing" });
  assert.equal(existsSync(dir), false);
  await mkdir(dir);
  assert.deepEqual(await ws.inspect(dir), { kind: "empty" });
  await personRepo(dir);
  assert.deepEqual(await ws.inspect(dir), { kind: "repository" });
  await mkdir(join(dir, "sub"));
  await writeFile(join(dir, "sub", "x.txt"), "x\n");
  assert.deepEqual(await ws.inspect(join(dir, "sub")), { kind: "inside" });
  assert.deepEqual(await ws.inspect(join(dir, "app.txt")), { kind: "file" });
  sh(dir, "checkout", "--quiet", "--detach");
  assert.deepEqual(await ws.inspect(dir), { kind: "detached" });
  const unborn = join(root, "unborn");
  await mkdir(unborn);
  sh(unborn, "init", "--quiet");
  assert.deepEqual(await ws.inspect(unborn), { kind: "repository" }, "a repository with no commit yet is one");
});

test("with consent, it becomes a repository whose first commit holds its files and whose second holds the rules", async (t) => {
  const { dir, ws } = await place(t);
  await mkdir(join(dir, "src"), { recursive: true });
  await writeFile(join(dir, "index.html"), "<p>hi</p>\n");
  await writeFile(join(dir, "src", "app.js"), "app\n");
  await writeFile(join(dir, ".gitignore"), "secret.env\n");
  await writeFile(join(dir, "secret.env"), "KEY=1\n");
  await mkdir(join(dir, ".littlewhale", "tmp"), { recursive: true });
  await writeFile(join(dir, ".littlewhale", "tmp", "x"), "x");
  const answer = await ws.prepare(dir, { rules: RULES, make: true });
  assert.deepEqual(answer, { base: DEFAULT_BRANCH, created: ["AGENTS.md", "docs/DEVELOPMENT.md"], initialized: true, note: null });
  assert.equal(sh(dir, "branch", "--show-current"), DEFAULT_BRANCH);
  assert.equal(sh(dir, "log", "--reverse", "--format=%an <%ae>|%cn|%s"), `${PERSON.name} <${PERSON.email}>|LittleWhale|Start the repository with the files that were here\nLittleWhale <agent@littlewhale.invalid>|LittleWhale|Add the project's working rules`);
  assert.equal(sh(dir, "ls-tree", "-r", "--name-only", "HEAD~1"), ".gitignore\nindex.html\nsrc/app.js");
  assert.equal(sh(dir, "show", "--name-only", "--format=", "HEAD"), "AGENTS.md\ndocs/DEVELOPMENT.md");
  // What a .gitignore leaves out stays where it was, uncommitted; nothing is left to commit, and nothing is pushed.
  assert.equal(await readFile(join(dir, "secret.env"), "utf8"), "KEY=1\n");
  assert.equal(sh(dir, "status", "--porcelain"), "");
  assert.equal(sh(dir, "remote"), "");
  assert.deepEqual(await ws.inspect(dir), { kind: "repository" });
  // With no identity of the person's, LittleWhale is the author of the first commit.
  const other = join(dir, "..", "other");
  await mkdir(other);
  await writeFile(join(other, "notes.txt"), "mine\n");
  const { home } = await place(t);
  const anonymous = workspaces({ run: ceiled, home, identity: async () => null });
  await anonymous.prepare(other, { rules: [], make: true });
  assert.equal(sh(other, "log", "--format=%an|%s"), "LittleWhale|Start the repository with the files that were here");
});

test("a stop between init and the first commit is finished with the files, not an empty commit", async (t) => {
  const { dir, ws } = await place(t);
  // As a stop leaves it: the files, git init done, the exclusion written, no commit.
  await mkdir(dir);
  await writeFile(join(dir, "notes.txt"), "mine\n");
  sh(dir, "init", "--quiet", `--initial-branch=${DEFAULT_BRANCH}`);
  const answer = await ws.prepare(dir, { rules: RULES, make: true });
  assert.deepEqual(answer.created, ["AGENTS.md", "docs/DEVELOPMENT.md"]);
  assert.equal(sh(dir, "log", "--reverse", "--format=%s"), "Start the repository with the files that were here\nAdd the project's working rules");
  assert.equal(sh(dir, "ls-tree", "--name-only", "HEAD~1"), "notes.txt");
  assert.equal(sh(dir, "status", "--porcelain"), "");
});

test("a missing git is said without the lock hint", async (t) => {
  const { root, dir, home } = await place(t);
  const nowhere = join(root, "no-programs");
  await mkdir(nowhere);
  const result = await runGit(["--version"], { cwd: root, env: { PATH: nowhere }, timeout: 5000 });
  assert.equal(result.code, null);
  assert.equal(result.missing, true);
  const ws = workspaces({ home, identity: PERSON, run: (args, options) => runGit(args, { ...options, env: { ...options.env, PATH: nowhere } }) });
  await mkdir(dir);
  await writeFile(join(dir, "notes.txt"), "mine\n");
  const answer = await ws.prepare(dir, { rules: RULES, make: true });
  assert.equal(answer.refusal, GIT_MISSING);
  assert.equal(GIT_MISSING, "The program git is not installed, or not on the PATH of LittleWhale's server. A board needs Git: install it from https://git-scm.com, then restart LittleWhale.");
  assert.doesNotMatch(answer.refusal, /lock/);
  assert.deepEqual(await readdir(dir), ["notes.txt"]);
  assert.deepEqual(await ws.inspect(dir), { kind: "no-git" });
  assert.deepEqual(await ws.inspect(join(root, "absent")), { kind: "no-git" }, "whatever the folder is");
  assert.equal((await ws.open(dir, { boardId: "dev", ticket: TICKET })).error, GIT_MISSING);
});

test("a missing folder is not taken for a missing git", async (t) => {
  const { root, ws } = await place(t);
  const absent = join(root, "absent");
  const result = await runGit(["status"], { cwd: absent, env: ENV, timeout: 5000 });
  assert.equal(result.code, null);
  assert.equal(result.missing, undefined);
  assert.match(result.stderr, /does not exist/);
  assert.deepEqual(await ws.inspect(absent), { kind: "missing" });
  const answer = await ws.open(absent, { boardId: "dev", ticket: TICKET });
  assert.notEqual(answer.error, GIT_MISSING);
  assert.match(answer.error, /is not a git repository/);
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

test("close discards what was left uncommitted, removes the worktree, keeps the branch, and says what it discarded", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await commitIn(opened.folder, "work.txt", "work\n");
  const head = sh(dir, "rev-parse", opened.branch);
  await writeFile(join(opened.folder, "app.txt"), "two\n");
  await mkdir(join(opened.folder, "attachments"));
  await writeFile(join(opened.folder, "attachments", "You are Developer.txt"), "a message\n");
  const answer = await ws.close(dir, { boardId: "dev", ticketId: "T-1" });
  assert.equal(answer.removed, true);
  assert.equal(answer.branch, opened.branch);
  assert.deepEqual(answer.deleted, []);
  assert.deepEqual(answer.discarded, { files: ["app.txt", "attachments/You are Developer.txt"], count: 2 });
  assert.equal(answer.committed, undefined);
  assert.equal(existsSync(opened.folder), false);
  assert.equal(sh(dir, "rev-parse", opened.branch), head, "nothing was committed");
  assert.equal(sh(dir, "show", `${opened.branch}:app.txt`), "one");
  // Called again: nothing to remove, no error.
  assert.deepEqual(await ws.close(dir, { boardId: "dev", ticketId: "T-1" }), { removed: false, branch: null, deleted: [], discarded: { files: [], count: 0 } });
});

test("close names at most twenty discarded paths, with their count", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  for (let n = 0; n < 25; n += 1) await writeFile(join(opened.folder, `left-${String(n).padStart(2, "0")}.txt`), "left\n");
  const answer = await ws.close(dir, { boardId: "dev", ticketId: "T-1" });
  assert.equal(answer.discarded.count, 25);
  assert.equal(answer.discarded.files.length, 20);
  assert.equal(existsSync(opened.folder), false);
});

test("uncommitted lists a work folder's changes and untracked files, at most twenty, with what is stopped half-way; ignored files are not listed", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  await ws.prepare(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.deepEqual(await ws.uncommitted(opened.folder), { files: [], count: 0, halfway: [] });
  await writeFile(join(opened.folder, "app.txt"), "two\n");
  await mkdir(join(opened.folder, "out"));
  await writeFile(join(opened.folder, "out", "new.txt"), "new\n");
  await mkdir(join(opened.folder, ".littlewhale"));
  await writeFile(join(opened.folder, ".littlewhale", "tmp.txt"), "the engine's\n");
  assert.deepEqual(await ws.uncommitted(opened.folder), { files: ["app.txt", "out/new.txt"], count: 2, halfway: [] });
  for (let n = 0; n < 30; n += 1) await writeFile(join(opened.folder, `more-${String(n).padStart(2, "0")}.txt`), "x\n");
  const many = await ws.uncommitted(opened.folder);
  assert.deepEqual([many.count, many.files.length], [32, 20]);
});

test("discard undoes what a call changed or added in a board's work folder, a merge half-way included, and refuses any other folder", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "story");
  const merger = await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-5", into: "story" });
  await commitIn(merger.folder, "app.txt", "story's\n");
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-6", title: "Task" }, parentBranch: "trunk" });
  await commitIn(task.folder, "app.txt", "task's\n");
  shFails(merger.folder, "merge", "--no-edit", task.branch);
  await writeFile(join(merger.folder, "scratch.txt"), "x\n");
  const head = sh(merger.folder, "rev-parse", "HEAD");
  const found = await ws.uncommitted(merger.folder);
  assert.deepEqual(found.halfway, ["a merge"]);
  const answer = await ws.discard(merger.folder);
  assert.deepEqual(answer.discarded, { files: found.files, count: found.count });
  assert.deepEqual(await ws.uncommitted(merger.folder), { files: [], count: 0, halfway: [] });
  assert.equal(sh(merger.folder, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(join(merger.folder, "app.txt"), "utf8"), "story's\n");
  // The person's directory is never discarded.
  await writeFile(join(dir, "mine.txt"), "mine\n");
  assert.match((await ws.discard(dir)).error, /board's work folder/);
  assert.equal(existsSync(join(dir, "mine.txt")), true);
});

test("discard puts back a tracked file a call changed or staged, with no operation half-way, and removes what it added", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  await ws.prepare(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  const head = sh(opened.folder, "rev-parse", "HEAD");
  await writeFile(join(opened.folder, "app.txt"), "changed by a review\n");
  await writeFile(join(opened.folder, "CLAUDE.md"), "staged by a review\n");
  sh(opened.folder, "add", "--", "CLAUDE.md");
  await writeFile(join(opened.folder, "notes.txt"), "added\n");
  const found = await ws.uncommitted(opened.folder);
  assert.deepEqual([found.count, found.halfway], [3, []]);
  const answer = await ws.discard(opened.folder);
  assert.deepEqual(answer, { discarded: { files: found.files, count: 3 }, halfway: [] });
  assert.equal(await readFile(join(opened.folder, "app.txt"), "utf8"), "one\n");
  assert.equal(await readFile(join(opened.folder, "CLAUDE.md"), "utf8"), "# Mine\n");
  assert.equal(existsSync(join(opened.folder, "notes.txt")), false);
  assert.equal(sh(opened.folder, "rev-parse", "HEAD"), head);
  assert.deepEqual(await ws.uncommitted(opened.folder), { files: [], count: 0, halfway: [] });
});

test("discard aborts a rebase stopped on a conflict: nothing is half-way after, and the branch is where it was", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  await ws.prepare(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  await commitIn(opened.folder, "app.txt", "the task's\n");
  const tip = sh(opened.folder, "rev-parse", "HEAD");
  await commitIn(dir, "app.txt", "the trunk's\n");
  shFails(opened.folder, "rebase", "trunk");
  assert.deepEqual((await ws.uncommitted(opened.folder)).halfway, ["a rebase"]);
  const answer = await ws.discard(opened.folder);
  assert.deepEqual(answer.halfway, ["a rebase"]);
  assert.deepEqual((await ws.uncommitted(opened.folder)).halfway, []);
  assert.equal(sh(opened.folder, "symbolic-ref", "--short", "HEAD"), opened.branch);
  assert.equal(sh(opened.folder, "rev-parse", "HEAD"), tip);
  assert.equal(sh(dir, "rev-parse", opened.branch), tip);
  assert.equal(await readFile(join(opened.folder, "app.txt"), "utf8"), "the task's\n");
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

test("sweep removes the worktrees of tickets that are no longer open, discarding what they left", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const open = await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: "Open" }, parentBranch: null });
  const gone = await ws.open(dir, { boardId: "dev", ticket: { id: "T-2", title: "Gone" }, parentBranch: null });
  const other = await ws.open(dir, { boardId: "other", ticket: { id: "T-2", title: "Gone" }, parentBranch: "trunk" }).catch((error) => error);
  assert.match(other.error, /checked out in/);
  const head = sh(dir, "rev-parse", gone.branch);
  await writeFile(join(gone.folder, "left.txt"), "left\n");
  const answer = await ws.sweep(dir, { boardId: "dev", openTickets: ["T-1"] });
  assert.deepEqual(answer, { closed: ["T-2"], errors: [], discarded: { "T-2": { files: ["left.txt"], count: 1 } } });
  assert.equal(existsSync(open.folder), true);
  assert.equal(existsSync(gone.folder), false);
  assert.equal(sh(dir, "rev-parse", gone.branch), head, "nothing was committed");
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
  // Made now, said so; given again as it is.
  assert.deepEqual(await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-7", into: "story" }), { folder, branch: "story", worktree: true, made: true });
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
  await ws.close(dir, { boardId: "dev", ticketId: "T-1" });
  assert.ok(calls.length > 0);
  for (const { args, options } of calls) {
    assert.ok(Array.isArray(args));
    assert.equal(options.env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(options.env.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(options.env.GIT_TERMINAL_PROMPT, "0");
    assert.ok(args.includes("core.hooksPath=/dev/null"));
    assert.ok(options.timeout > 0);
    assert.ok(!args.some((arg) => /^(rebase|filter-branch|push)$/.test(arg)), args.join(" "));
    // A reset only throws away what a work folder holds uncommitted: it never moves a branch.
    if (args.includes("reset")) assert.deepEqual(args.slice(args.indexOf("reset")), ["reset", "--hard", "--quiet", "HEAD"]);
  }
});

/** Run git as the person would, expecting it to fail (a merge that stops on a conflict). */
test("a worktree whose merge stopped on conflicts is closed by close and by sweep, the merge aborted and nothing committed", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  sh(dir, "branch", "story");
  const merger = await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-5", into: "story" });
  await commitIn(merger.folder, "app.txt", "story's\n");
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-6", title: "Task" }, parentBranch: "trunk" });
  await commitIn(task.folder, "app.txt", "task's\n");
  shFails(merger.folder, "merge", "--no-edit", task.branch);
  const story = sh(dir, "rev-parse", "story");
  const closed = await ws.close(dir, { boardId: "dev", ticketId: "T-5" });
  assert.equal(closed.removed, true);
  assert.deepEqual(closed.discarded, { files: ["app.txt"], count: 1 });
  assert.equal(sh(dir, "rev-parse", "story"), story);
  assert.equal(existsSync(merger.folder), false);
  const again = await ws.mergeFolder(dir, { boardId: "dev", ticketId: "T-5", into: "story" });
  shFails(again.folder, "merge", "--no-edit", task.branch);
  const swept = await ws.sweep(dir, { boardId: "dev", openTickets: [] });
  assert.deepEqual([swept.closed.sort(), swept.errors], [["T-5", "T-6"], []]);
  assert.equal(sh(dir, "rev-parse", "story"), story);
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

test("a dirty worktree on a detached HEAD is closed too, what it held discarded", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const opened = await ws.open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  sh(opened.folder, "checkout", "--quiet", "--detach");
  await writeFile(join(opened.folder, "left.txt"), "left\n");
  const answer = await ws.close(dir, { boardId: "dev", ticketId: "T-1" });
  assert.deepEqual([answer.removed, answer.discarded], [true, { files: ["left.txt"], count: 1 }]);
  assert.equal(existsSync(opened.folder), false);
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

test("the runner stops a git command at its timeout, and only a timeout names the lock git may leave", async (t) => {
  const { root, dir, home } = await place(t);
  await personRepo(dir);
  const result = await runGit(["hash-object", "--stdin"], { cwd: root, env: ENV, timeout: 200 });
  assert.equal(result.code, null);
  assert.equal(result.timedOut, true);
  assert.match(result.stderr, /timed out after 200 ms/);
  const ending = (answer) => workspaces({ home, identity: PERSON, run: (args, options) => (args.includes("update-ref") ? Promise.resolve(answer) : runGit(args, options)) });
  const timedOut = await ending({ code: null, timedOut: true, stdout: "", stderr: "timed out after 1 ms" }).open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.match(timedOut.error, /timed out.*lock file/);
  const stopped = await ending({ code: null, stdout: "", stderr: "stopped" }).open(dir, { boardId: "dev", ticket: TICKET, parentBranch: null });
  assert.match(stopped.error, /git update-ref failed/);
  assert.doesNotMatch(stopped.error, /lock/);
});

test("a git command stopped for printing too much is said as that, not as a timeout", async (t) => {
  const { root, dir } = await place(t);
  await mkdir(dir);
  sh(dir, "init", "--quiet");
  await writeFile(join(root, "big.bin"), Buffer.alloc(17 * 1024 * 1024, 120));
  const blob = sh(dir, "hash-object", "-w", "--", join(root, "big.bin"));
  const result = await runGit(["cat-file", "-p", blob], { cwd: dir, env: ENV, timeout: 60_000 });
  assert.equal(result.code, null);
  assert.equal(result.timedOut, undefined);
  assert.match(result.stderr, /printed more than 16 MiB and was stopped/);
});

// A board's setup command, run once in each work folder it makes.

test("the setup command runs once in a work folder, with a shell, the folder as its working directory", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  assert.equal(SETUP_TIMEOUT, 15 * 60 * 1000);
  await ws.prepare(dir, { rules: RULES });
  const { folder } = await ws.open(dir, { boardId: "dev", ticket: TICKET });
  // What the command makes is ignored by the project, as an install's folder is.
  await commitIn(folder, ".gitignore", "made.txt\n");
  const first = await ws.setup(folder, { command: "echo installed > made.txt && echo done" });
  assert.equal(first.ran, true);
  assert.equal(first.error, undefined);
  assert.match(first.output, /done/);
  assert.equal(await readFile(join(folder, "made.txt"), "utf8"), "installed\n");
  await rm(join(folder, "made.txt"));
  assert.deepEqual(await ws.setup(folder, { command: "echo installed > made.txt && echo done" }), { ran: false }, "once per folder");
  assert.equal(existsSync(join(folder, "made.txt")), false);
  assert.equal(sh(folder, "status", "--porcelain"), "", "what it keeps to know it ran is not part of the work");
  assert.deepEqual(await ws.setup(folder, { command: "" }), { ran: false }, "an empty setup runs nothing");
  assert.deepEqual(await ws.setup(folder, { command: "  " }), { ran: false });
});

test("a setup command that fails answers its exit code and last lines, and runs again the next time", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const { folder } = await ws.open(dir, { boardId: "dev", ticket: TICKET });
  const command = "echo counting >> tries.txt; echo 'npm ERR! missing script: setup' >&2; exit 3";
  const failed = await ws.setup(folder, { command });
  assert.equal(failed.ran, true);
  assert.equal(failed.code, 3);
  assert.equal(failed.error, `The setup command ${JSON.stringify(command)} ended with exit code 3. Its last lines: npm ERR! missing script: setup`);
  await ws.setup(folder, { command });
  assert.equal(await readFile(join(folder, "tries.txt"), "utf8"), "counting\ncounting\n");
});

test("a setup command that outlasts its time limit is stopped with everything it started", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const { folder } = await ws.open(dir, { boardId: "dev", ticket: TICKET });
  const began = Date.now();
  const answer = await ws.setup(folder, { command: "echo starting; sleep 30 & sleep 30", timeout: 300 });
  assert.ok(Date.now() - began < 10_000, "it does not wait for the command");
  assert.equal(answer.timedOut, true);
  assert.equal(answer.error, `The setup command "echo starting; sleep 30 & sleep 30" ran out of its time limit (0.3 seconds) and was stopped. Its last lines: starting`);
  // What it started in the background ends too.
  const started = await ws.setup(folder, { command: "echo $$ > ../shell.pid; sleep 30 & echo $! > ../child.pid; sleep 30", timeout: 300 });
  assert.equal(started.timedOut, true);
  await gone(Number(await readFile(join(folder, "..", "child.pid"), "utf8")));
});

/** Wait, at most a few seconds, until no process has the id `pid`. */
async function gone(pid) {
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let n = 0; n < 60 && alive(); n += 1) await new Promise((done) => setTimeout(done, 100));
  assert.equal(alive(), false, `the process ${pid} still runs`);
}

test("a setup command stopped by a signal says which; one the board stops through its signal ends with everything it started", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const { folder } = await ws.open(dir, { boardId: "dev", ticket: TICKET });
  const killed = await ws.setup(folder, { command: "echo going; kill -9 $$" });
  assert.equal(killed.error, 'The setup command "echo going; kill -9 $$" was stopped by SIGKILL. Its last lines: going');
  assert.equal(killed.signal, "SIGKILL");
  const controller = new AbortController();
  const began = Date.now();
  const running = ws.setup(folder, { command: "sleep 30 & echo $! > ../child.pid; sleep 30", signal: controller.signal });
  while (!existsSync(join(folder, "..", "child.pid"))) await new Promise((done) => setTimeout(done, 20));
  controller.abort();
  const stopped = await running;
  assert.ok(Date.now() - began < 5000, "it answers at once");
  assert.equal(stopped.aborted, true);
  assert.equal(stopped.error, 'The setup command "sleep 30 & echo $! > ../child.pid; sleep 30" was stopped by the board before it ended.');
  await gone(Number(await readFile(join(folder, "..", "child.pid"), "utf8")));
  // A signal aborted already runs nothing.
  assert.deepEqual(await ws.setup(folder, { command: "echo no > no.txt", signal: controller.signal }), { ran: false, aborted: true });
  assert.equal(existsSync(join(folder, "no.txt")), false);
});

test("a setup command that leaves changes git lists fails, naming them, and the folder is left as it was", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const { folder } = await ws.open(dir, { boardId: "dev", ticket: TICKET });
  const command = "echo two >> app.txt; echo made > stray.txt";
  const answer = await ws.setup(folder, { command });
  assert.equal(answer.ran, true);
  assert.equal(answer.error, `The setup command ${JSON.stringify(command)} left changes that git lists in the work folder: app.txt, stray.txt. Make it change no file of the project, or list what it makes in the project's .gitignore; the board commits none of it.`);
  assert.equal(sh(folder, "status", "--porcelain"), "", "what it changed is undone");
  // Not marked as done: it runs again the next time.
  const again = await ws.setup(folder, { command });
  assert.equal(again.ran, true);
  assert.match(again.error, /left changes that git lists/);
});

test("the setup command runs only in a board's work folder", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const answer = await ws.setup(dir, { command: "echo no > no.txt" });
  assert.match(answer.error, /is not a board's work folder/);
  assert.equal(existsSync(join(dir, "no.txt")), false);
});

/** A story's branch with a work folder, and a task's work folder cut from it: `{ story, task }`, each `{ branch, folder }`. */
async function storyAndTask(dir, ws) {
  await personRepo(dir);
  const story = await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: "Story" }, parentBranch: null });
  const task = await ws.open(dir, { boardId: "dev", ticket: { id: "T-2", title: "Task" }, parentBranch: story.branch });
  return { story, task };
}
const TASK = { id: "T-2", title: "Task" };

test("update: a work folder already up to date with the branch it was cut from is left as it is", async (t) => {
  const { dir, ws } = await place(t);
  const { story, task } = await storyAndTask(dir, ws);
  const head = sh(task.folder, "rev-parse", "HEAD");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: null });
  await commitIn(task.folder, "own.txt", "own\n");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: null });
  assert.notEqual(sh(task.folder, "rev-parse", "HEAD"), head);
});

test("update: a branch with no commit of its own is moved forward to the branch it was cut from, and its folder follows", async (t) => {
  const { dir, ws } = await place(t);
  const { story, task } = await storyAndTask(dir, ws);
  await commitIn(story.folder, "fix.txt", "fixed\n");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: "forward" });
  assert.equal(sh(task.folder, "rev-parse", "HEAD"), sh(dir, "rev-parse", story.branch));
  assert.equal(await readFile(join(task.folder, "fix.txt"), "utf8"), "fixed\n");
  assert.equal(sh(task.folder, "status", "--porcelain"), "");
});

test("update: a branch with commits of its own gets the other branch merged in, a merge commit by LittleWhale that says what it is", async (t) => {
  const { dir, ws } = await place(t);
  const { story, task } = await storyAndTask(dir, ws);
  await commitIn(task.folder, "own.txt", "own\n");
  await commitIn(story.folder, "fix.txt", "fixed\n");
  const own = sh(task.folder, "rev-parse", "HEAD");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: "merged" });
  assert.equal(sh(task.folder, "rev-parse", "HEAD^1"), own);
  assert.equal(sh(task.folder, "rev-parse", "HEAD^2"), sh(dir, "rev-parse", story.branch));
  assert.equal(sh(task.folder, "log", "-1", "--format=%an <%ae>|%cn <%ce>"), `${LITTLEWHALE.name} <${LITTLEWHALE.email}>|${LITTLEWHALE.name} <${LITTLEWHALE.email}>`);
  assert.equal(sh(task.folder, "log", "-1", "--format=%s"), `Merge ${story.branch} into ${task.branch}`);
  assert.match(sh(task.folder, "log", "-1", "--format=%b"), /Kanban board/);
  assert.equal(await readFile(join(task.folder, "fix.txt"), "utf8"), "fixed\n");
  assert.equal(await readFile(join(task.folder, "own.txt"), "utf8"), "own\n");
  assert.equal(sh(task.folder, "status", "--porcelain"), "");
  // What the work changed is still only its own, compared with the branch it was cut from.
  assert.equal(sh(task.folder, "diff", "--name-only", `${story.branch}...HEAD`), "own.txt");
});

test("update: a merge that does not go cleanly is taken back whole, and the folder is left as it was", async (t) => {
  const { dir, ws } = await place(t);
  const { story, task } = await storyAndTask(dir, ws);
  await commitIn(task.folder, "app.txt", "task\n");
  await commitIn(story.folder, "app.txt", "story\n");
  const head = sh(task.folder, "rev-parse", "HEAD");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: "conflict" });
  assert.equal(sh(task.folder, "rev-parse", "HEAD"), head);
  assert.equal(sh(task.folder, "status", "--porcelain"), "");
  assert.equal(existsSync(join(sh(task.folder, "rev-parse", "--absolute-git-dir"), "MERGE_HEAD")), false);
  assert.equal(await readFile(join(task.folder, "app.txt"), "utf8"), "task\n");
});

test("update: a folder with changes not committed, or an operation left half way, is held as it is; a forward that touches nothing of it goes on", async (t) => {
  const { dir, ws } = await place(t);
  const { story, task } = await storyAndTask(dir, ws);
  await commitIn(story.folder, "fix.txt", "fixed\n");
  // An untouched change: the forward goes on, and the change stays.
  await writeFile(join(task.folder, "notes.txt"), "mine\n");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: "forward" });
  assert.equal(await readFile(join(task.folder, "notes.txt"), "utf8"), "mine\n");
  // A change to a file the forward would touch: held, nothing moved.
  await commitIn(story.folder, "app.txt", "story\n");
  await writeFile(join(task.folder, "app.txt"), "dirty\n");
  const head = sh(task.folder, "rev-parse", "HEAD");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: "held" });
  assert.equal(sh(task.folder, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(join(task.folder, "app.txt"), "utf8"), "dirty\n");
  // Commits of its own and a change not committed: no merge is made over it.
  await writeFile(join(task.folder, "app.txt"), "one\n");
  await commitIn(task.folder, "own.txt", "own\n");
  await writeFile(join(task.folder, "own.txt"), "changed\n");
  const mine = sh(task.folder, "rev-parse", "HEAD");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: "held" });
  assert.equal(sh(task.folder, "rev-parse", "HEAD"), mine);
  assert.equal(await readFile(join(task.folder, "own.txt"), "utf8"), "changed\n");
});

test("update: a folder in the middle of a merge is held, the merge left as it stands", async (t) => {
  const { dir, ws } = await place(t);
  const { story, task } = await storyAndTask(dir, ws);
  await commitIn(task.folder, "app.txt", "task\n");
  await commitIn(story.folder, "app.txt", "story\n");
  shFails(task.folder, "merge", "--quiet", story.branch);
  const gitDir = sh(task.folder, "rev-parse", "--absolute-git-dir");
  assert.equal(existsSync(join(gitDir, "MERGE_HEAD")), true);
  await commitIn(story.folder, "more.txt", "more\n");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: "held" });
  assert.equal(existsSync(join(gitDir, "MERGE_HEAD")), true);
});

test("update: a branch with no work folder, or one the person's directory has checked out, is not touched; a missing branch is an error", async (t) => {
  const { dir, ws } = await place(t);
  await personRepo(dir);
  const story = await ws.open(dir, { boardId: "dev", ticket: { id: "T-1", title: "Story" }, parentBranch: null });
  await ws.branch(dir, { ticket: TASK, parentBranch: story.branch });
  await commitIn(story.folder, "fix.txt", "fixed\n");
  const before = sh(dir, "rev-parse", "kanban/T-2-task");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: null });
  assert.equal(sh(dir, "rev-parse", "kanban/T-2-task"), before);
  assert.match((await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: "nope" })).error, /nope/);
  // The person checked the branch out in their own directory: it is theirs there, and nothing is merged into it.
  sh(dir, "checkout", "--quiet", "kanban/T-2-task");
  const status = sh(dir, "status", "--porcelain");
  assert.deepEqual(await ws.update(dir, { boardId: "dev", ticket: TASK, parentBranch: story.branch }), { updated: null });
  assert.equal(sh(dir, "rev-parse", "HEAD"), before);
  assert.equal(sh(dir, "rev-parse", "--abbrev-ref", "HEAD"), "kanban/T-2-task");
  assert.equal(sh(dir, "status", "--porcelain"), status);
});
