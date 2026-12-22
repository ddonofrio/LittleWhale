// The OS sandbox's profiles: the Seatbelt profile `sandbox-exec` runs a command under on macOS, and the bubblewrap
// arguments on Linux, from what a launch may read, write, and reach. Plain functions: they build text and argv and
// touch nothing. Which backend a host has, and whether a launch uses one, is rule.mjs's and plugin.mjs's.
//
// The Seatbelt profile follows DeepSeek Harness's (packages/sandbox/sandbox-local/src/profiles.ts, MIT: allow by
// default, deny every write, grant the writable roots) with the read scope, `.git`, and network rules of Unsloth
// Studio's (studio/backend/core/inference/sandbox_macos.py, AGPL-3.0, commit 2453070): its system read roots, its
// device grants, `/dev/fd`, and the proxy-only outbound rule. Writes go to the environment only: not to the system's
// temporary folders, which DeepSeek Harness grants.

import { within } from "./tool-folders.mjs";

/** Where Seatbelt's runner lives on macOS. */
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** Devices every launch may read and write (Unsloth Studio's `_DEVICES`, with the terminal). */
const DEVICES = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/tty", "/dev/dtracehelper"];

/**
 * Folders that hold users' and the machine's own data, whose files a launch under the `environment-and-system` read
 * scope may not read: the homes, other volumes, and the per-user and system temporary and state folders.
 */
export const PRIVATE_ROOTS_DARWIN = ["/Users", "/Volumes", "/private/var", "/private/tmp", "/cores", "/opt", "/Network", "/home", "/root"];

/**
 * Paths under the private roots that commands need to start and that hold no user data (Unsloth Studio's
 * `_READ_ROOTS`, `_OPTIONAL_READ_ROOTS`, and what `/bin/sh` and `git` read on macOS).
 */
export const SYSTEM_EXCEPTIONS_DARWIN = [
  "/private/var/db/timezone", "/private/var/select", "/private/var/db/xcode_select_link", "/private/var/db/dyld", "/private/var/run/mDNSResponder",
  "/opt/homebrew", "/opt/local",
];

/**
 * Whether commands under the `environment-and-system` read scope may read nothing of a path unless it is opened to them.
 * @param {string} path  a real path
 * @param {"macos-seatbelt" | "bubblewrap"} backend
 * @returns {boolean}
 */
export function closedToCommands(path, backend) {
  const under = (roots) => roots.some((root) => within(path, root));
  return backend === "macos-seatbelt" ? under(PRIVATE_ROOTS_DARWIN) && !under(SYSTEM_EXCEPTIONS_DARWIN) : !under(SYSTEM_ROOTS_LINUX);
}

/** The per-user cache file `xcrun` writes on every `git` or `python3` call on macOS, outside TMPDIR. */
const XCRUN_CACHE = '(regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db")';

/**
 * A path as an SBPL string literal.
 * @param {string} path
 * @returns {string}
 */
export function sbplString(path) {
  return `"${String(path).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * What one launch may touch.
 * @typedef {object} Confinement
 * @property {string} environment  the environment's real path: readable and writable
 * @property {string[]} [writable]  further real folders that are writable (the private temporary folder is inside the environment)
 * @property {"all" | "environment-and-system"} readScope
 * @property {import("./tool-folders.mjs").ToolGrant} [readable]  what else may be read under `environment-and-system`:
 *   the user's tools and the folders the user names
 * @property {boolean} gitReadOnly  the environment's `.git` folder is not writable
 * @property {import("./worktree.mjs").WorktreeGrant | null} [gitWorktree]  what a linked worktree's commit may write in
 *   the main repository's git folder; left out when `gitReadOnly` is on
 * @property {boolean} [ownShell]  signals reach only what the launch started, and nothing opens on the user's screen; the
 *   run's other processes are the engine's to stop (own-programs.mjs)
 * @property {{ mode: "allow" | "deny" | "proxy", port?: number }} network  `proxy`: only the loopback port of the egress proxy
 */

/** Nothing more to read. */
const NOTHING = { folders: [], files: [], links: [] };

/**
 * The Seatbelt profile of one launch.
 * @param {Confinement} confinement
 * @returns {string}
 */
export function seatbeltProfile({ environment, writable = [], readScope, readable = NOTHING, gitReadOnly, gitWorktree = null, ownShell = false, network }) {
  const roots = [environment, ...writable];
  const worktree = gitReadOnly ? null : gitWorktree;
  const lines = ["(version 1)", "(allow default)", "(deny file-write*)"];
  lines.push(`(allow file-write* ${[...roots.map((root) => `(subpath ${sbplString(root)})`), ...DEVICES.map((device) => `(literal ${sbplString(device)})`), '(regex #"^/dev/fd/[0-9]+$")', XCRUN_CACHE].join(" ")})`);
  if (gitReadOnly) lines.push(`(deny file-write* (subpath ${sbplString(`${environment}/.git`)}))`);
  if (worktree) {
    // Later rules win: the grant opens its folders and files, then closes again the packs, `info`, the two folders
    // themselves (a rename or removal of the folder is a write of its own path), and the worktree's HEAD and metadata.
    lines.push(`(allow file-write* ${[...worktree.writeFolders.map((path) => `(subpath ${sbplString(path)})`), ...worktree.writeFiles.map((path) => `(literal ${sbplString(path)})`)].join(" ")})`);
    lines.push(`(deny file-write* ${[...worktree.readOnlyFolders.map((path) => `(subpath ${sbplString(path)})`), ...(worktree.readOnlyPaths ?? []).map((path) => `(literal ${sbplString(path)})`)].join(" ")})`);
  }
  if (readScope === "environment-and-system") {
    lines.push(`(deny file-read-data ${PRIVATE_ROOTS_DARWIN.map((root) => `(subpath ${sbplString(root)})`).join(" ")})`);
    lines.push(`(allow file-read-data ${[...roots, ...(worktree?.read ?? []), ...readable.folders, ...SYSTEM_EXCEPTIONS_DARWIN].map((root) => `(subpath ${sbplString(root)})`).join(" ")} ${[...readable.files.map((file) => `(literal ${sbplString(file)})`), XCRUN_CACHE].join(" ")})`);
  }
  if (ownShell) {
    // `lsopen` is what `open` does; an Apple event is what drives another application.
    lines.push("(deny signal)", "(allow signal (target self) (target children) (target same-sandbox))", "(deny lsopen)", "(deny appleevent-send)");
  }
  if (network.mode === "deny" || network.mode === "proxy") {
    // Filtered to IP: unix sockets (the DNS resolver's among them) stay reachable.
    lines.push('(deny network-outbound (remote ip "*:*"))');
    if (network.mode === "proxy") lines.push(`(allow network-outbound (remote ip "localhost:${Number(network.port)}"))`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * System folders a bubblewrap launch under the `environment-and-system` read scope binds read-only, with Homebrew's
 * fixed folder, as SYSTEM_EXCEPTIONS_DARWIN has it on macOS.
 */
export const SYSTEM_ROOTS_LINUX = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/etc", "/opt", "/nix", "/snap", "/home/linuxbrew/.linuxbrew"];

/**
 * The bubblewrap arguments of one launch, before the command: the read scope as binds, the writable roots bound
 * read-write, `.git` bound read-only, a fresh `/tmp`, the readable tools (each link made again, since the folder it is
 * in is not there), and no network when it is denied. Untested on a Linux host.
 *
 * A linked worktree's grant (`gitWorktree`) is left out here. Git moves a branch by renaming its lock over the ref,
 * which a bind mount of the ref cannot take, and binding `refs/heads/` would open every branch; and a file that does
 * not exist yet, such as the worktree's `config.worktree`, cannot be bound read-only inside a writable folder. The
 * launcher tells the user instead (worktree.mjs's `WORKTREE_BWRAP_NOTICE`).
 * @param {Confinement} confinement
 * @param {(path: string) => boolean} [exists]
 * @returns {string[]}
 */
export function bwrapArgs({ environment, writable = [], readScope, readable = NOTHING, gitReadOnly, network }, exists = () => true) {
  const args = ["--die-with-parent", "--new-session", "--unshare-pid", "--unshare-ipc", "--dev", "/dev", "--proc", "/proc"];
  if (readScope === "all") args.push("--ro-bind", "/", "/");
  else for (const root of SYSTEM_ROOTS_LINUX) if (exists(root)) args.push("--ro-bind", root, root);
  args.push("--tmpfs", "/tmp");
  if (readScope !== "all") {
    for (const { path, target } of readable.links) args.push("--symlink", target, path);
    for (const path of [...readable.folders, ...readable.files]) args.push("--ro-bind-try", path, path);
  }
  for (const root of [environment, ...writable]) args.push("--bind", root, root);
  if (gitReadOnly && exists(`${environment}/.git`)) args.push("--ro-bind", `${environment}/.git`, `${environment}/.git`);
  if (network.mode === "deny") args.push("--unshare-net");
  return args;
}
