// A linked git worktree's git data, for the `gitWorktreeCommits` option: whether an environment folder is a linked
// worktree (its `.git` is a file naming `<common>/worktrees/<name>`, whose `commondir` leads to the main repository's
// git folder and whose `gitdir` points back to the folder), which branch it has checked out, and what a commit from
// it needs to write in the main repository's git folder (`worktreeGrant`). It reads files and writes none; the
// profiles that apply the grant are profile.mjs's, and when it is worked out is plugin.mjs's.
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/**
 * A linked worktree's git folders, by real path, and its branch.
 * @typedef {object} LinkedWorktree
 * @property {string} common  the main repository's git folder
 * @property {string} admin  the worktree's own git folder, `<common>/worktrees/<name>`
 * @property {string} name
 * @property {string | null} branch  the branch under `refs/heads` it has checked out; null when detached, or when
 *   the main checkout or another worktree has the same branch checked out
 */

/**
 * What a commit from a linked worktree may write, and read, in the main repository's git folder.
 * @typedef {object} WorktreeGrant
 * @property {string[]} read  folders a launch may read under the narrow read scope
 * @property {string[]} writeFolders  folders a launch may write
 * @property {string[]} writeFiles  single files a launch may write: the branch's ref, its lock, and its reflog, and
 *   `packed-refs.lock`
 * @property {string[]} readOnlyFolders  folders inside the writable ones that stay unwritable
 * @property {string[]} readOnlyPaths  single paths that stay unwritable: the writable folders themselves (so neither
 *   can be renamed or moved, as a folder moved out, changed, and moved back would be), and in the worktree's own git
 *   folder its HEAD (which names the branch a later node is granted), `gitdir` and `commondir` (which tie the folder
 *   to this worktree), and `config.worktree` (configuration git reads outside the sandbox too)
 */

/** What the user is told, once per node, when the host's sandbox is bubblewrap and the option would apply. */
export const WORKTREE_BWRAP_NOTICE = "Commits from a git worktree are not granted under bubblewrap, this host's OS sandbox: a commit there cannot move its branch, so git add and git commit from this worktree stay refused. They work under macOS's sandbox.";

/** The launch record's limitation for the same case. */
export const WORKTREE_BWRAP_LIMITATION = "worktree_commits_not_granted_under_bubblewrap";

/**
 * Whether a name is a plain branch name: what `git check-ref-format` accepts, less what could leave `refs/heads`.
 * @param {string} name
 * @returns {boolean}
 */
export function validBranch(name) {
  if (typeof name !== "string" || !name || name === "@") return false;
  if (name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith(".")) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{")) return false;
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false;
  return name.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"));
}

/**
 * The branch a HEAD file names, or null when it names none, another kind of ref, or an unsafe name.
 * @param {string} text  the HEAD file's contents
 * @returns {string | null}
 */
export function branchOf(text) {
  const match = /^ref: refs\/heads\/(.+)$/.exec(String(text).trim());
  return match && validBranch(match[1]) ? match[1] : null;
}

/** A file's text, or null. */
function textOf(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * The linked worktree an environment folder is, or null when it is none (a main checkout, a plain folder, a
 * submodule, or a `.git` file whose worktree does not point back to this folder).
 * @param {string} environment  the folder
 * @returns {LinkedWorktree | null}
 */
export function linkedWorktree(environment) {
  try {
    const folder = realpathSync(environment);
    const dotGit = join(folder, ".git");
    if (!lstatSync(dotGit).isFile()) return null;
    const pointer = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, "utf8"));
    if (!pointer) return null;
    const admin = realpathSync(resolve(folder, pointer[1].trim()));
    const commondir = textOf(join(admin, "commondir"));
    if (commondir === null) return null;
    const common = realpathSync(resolve(admin, commondir.trim()));
    if (dirname(admin) !== join(common, "worktrees")) return null;
    // The worktree's gitdir is written by git, outside the folder: a .git file the folder's own commands wrote
    // cannot lead here unless the worktree is this folder's.
    const back = textOf(join(admin, "gitdir"));
    if (back === null || realpathSync(resolve(admin, back.trim())) !== dotGit) return null;
    let branch = branchOf(textOf(join(admin, "HEAD")) ?? "");
    if (branch) {
      const others = [join(common, "HEAD"), ...readdirSync(join(common, "worktrees")).filter((name) => name !== basename(admin)).map((name) => join(common, "worktrees", name, "HEAD"))];
      if (others.some((head) => branchOf(textOf(head) ?? "") === branch)) branch = null;
    }
    return { common, admin, name: basename(admin), branch };
  } catch {
    return null;
  }
}

/**
 * What a commit from a linked worktree needs in the main repository's git folder: the worktree's own git folder
 * (its index and HEAD's reflog; not HEAD itself, `gitdir`, `commondir`, or `config.worktree`), the object store without its packs and its `info` folder (new loose objects;
 * `info` holds `alternates`), the branch's ref, its lock, and its reflog, and the lock of `packed-refs` (not
 * `packed-refs` itself): after every commit git deletes the pseudo-refs `CHERRY_PICK_HEAD` and `REVERT_HEAD` in a ref
 * transaction that takes that lock, finds nothing to delete, and lets it go; without it each commit prints an error.
 * @param {LinkedWorktree} worktree
 * @returns {WorktreeGrant}
 */
export function worktreeGrant({ common, admin, branch }) {
  const objects = join(common, "objects");
  return {
    read: [common],
    writeFolders: [admin, objects],
    writeFiles: [...(branch ? [join(common, "refs/heads", branch), `${join(common, "refs/heads", branch)}.lock`, join(common, "logs/refs/heads", branch)] : []), join(common, "packed-refs.lock")],
    readOnlyFolders: [join(objects, "pack"), join(objects, "info")],
    readOnlyPaths: [admin, objects, ...["HEAD", "gitdir", "commondir", "config.worktree"].map((file) => join(admin, file))],
  };
}
