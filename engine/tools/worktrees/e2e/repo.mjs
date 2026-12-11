// Git checkouts for the worktrees family's end-to-end tests, made with the machine's git.
import { execFileSync } from "node:child_process";

/**
 * Make a folder a git checkout of what it holds, with one commit on `main`.
 * @param {string} folder
 */
export function commitAll(folder) {
  const git = (...args) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("-c", "user.name=LittleWhale", "-c", "user.email=tests@littlewhale.invalid", "commit", "-q", "-m", "Start");
}

/**
 * The branches of a checkout.
 * @param {string} folder
 * @returns {string[]}
 */
export function branches(folder) {
  return execFileSync("git", ["branch", "--format=%(refname:short)"], { cwd: folder }).toString().split("\n").filter(Boolean).sort();
}
