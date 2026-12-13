// Git repositories for the pull-requests family's end-to-end tests: a test makes its own, in its working folder or
// in a temporary folder it removes, with `git init` and a first commit, and reads them back with git. Nothing here
// talks to the engine.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** The identity and settings of the commits a test makes itself. */
const TEST_GIT = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"];

/**
 * Run git in a folder and return what it printed, trimmed.
 * @param {string} cwd
 * @param {...string} args
 * @returns {string}
 */
export function git(cwd, ...args) {
  return execFileSync("git", [...TEST_GIT, ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * Whether a git command succeeds in a folder.
 * @param {string} cwd
 * @param {...string} args
 * @returns {boolean}
 */
export function gitOk(cwd, ...args) {
  try {
    git(cwd, ...args);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write files under a folder.
 * @param {string} folder
 * @param {Record<string, string>} files
 */
export function writeFiles(folder, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

/**
 * Make a folder a repository on `main` with one commit of the files given, or none when `files` is null.
 * @param {string} folder
 * @param {Record<string, string> | null} [files]
 * @param {string} [message]
 * @returns {string | null}  the commit
 */
export function initRepository(folder, files = { "README.md": "# Pod\n" }, message = "Initial commit") {
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "--quiet", "-b", "main");
  if (!files) return null;
  return commitFiles(folder, files, message);
}

/**
 * Commit files on the branch checked out.
 * @param {string} folder
 * @param {Record<string, string>} files
 * @param {string} message
 * @returns {string}  the commit
 */
export function commitFiles(folder, files, message) {
  writeFiles(folder, files);
  git(folder, "add", "-A");
  git(folder, "commit", "--quiet", "-m", message);
  return git(folder, "rev-parse", "HEAD");
}

/**
 * A repository in a temporary folder of its own, named `name`, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @param {string} name
 * @param {Record<string, string> | null} [files]
 * @returns {{ path: string, head: string | null }}
 */
export function temporaryRepository(t, name, files) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-pr-repo-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, name);
  return { path, head: initRepository(path, files) };
}
