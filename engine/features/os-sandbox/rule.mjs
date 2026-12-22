// The OS sandbox's decisions, as plain functions: which backend a host offers, what a launch runs under at each
// level (`launchPlan`), the record each launch leaves, where an environment's runtime folder is and whether an
// existing one may be used, whether a command changes a git repository, and the texts the model and the user read. The profiles are profile.mjs's; plugin.mjs applies these.
//
// The levels and the launch record follow Unsloth Studio (AGPL-3.0, commit 2453070,
// studio/backend/core/inference/os_sandbox.py: `auto`, `required`, `software`, `full`, `ToolExecutionRecord`); the
// git commands follow Kilo Code (MIT, commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9,
// packages/opencode/src/kilocode/sandbox/git.ts).
import { createHash } from "node:crypto";

/** The levels of `sandbox`. */
export const LEVELS = ["off", "software", "os-preferred", "os-required"];

/** The choices of `sandboxReadScope`. */
export const READ_SCOPES = ["all", "environment-and-system"];

/** The choices of `escalation`. */
export const ESCALATIONS = ["off", "ask"];

/** The choices of `outsideHardLinks`: what a file hard-linked from outside the environment does to shell calls. */
export const HARD_LINK_CHOICES = ["ignore", "notice", "refuse"];

/**
 * Told to the user once per node when the environment holds files hard-linked from outside it.
 * @param {{ count: number, example: string }} links
 * @returns {string}
 */
export function hardLinkNotice({ count, example }) {
  return `The environment holds ${count} file${count === 1 ? "" : "s"} hard-linked from outside it (such as ${example}), as package managers like pnpm link them from a store: a command that writes to one changes the file everywhere it is linked.`;
}

/**
 * Sent to the model when shell calls are refused for files hard-linked from outside the environment (Unsloth
 * Studio's `_HARD_LINKED` reason, worded as the host-channel refusal).
 * @param {{ count: number, example: string }} links
 * @returns {string}
 */
export function hardLinkText({ count, example }) {
  return `this command was not run: the environment folder contains ${count} file${count === 1 ? "" : "s"} hard-linked from outside it, such as ${example}. A command that wrote to one would change a file outside the folder. Ask the user to copy the files instead of linking them, then run the command again.`;
}

/**
 * Told to the user once per node when the environment is too large to scan within the budget.
 * @param {number} entries
 * @param {number} seconds
 * @returns {string}
 */
export function incompleteScanNotice(entries, seconds) {
  return `The environment was not fully scanned for sockets, pipes, devices, and outside hard links: it holds more than ${entries} entries or takes longer than ${seconds} seconds to walk. Shell commands run without that check.`;
}

/**
 * Told to the user once per node when entries of `sandboxReadFolders` name nothing on this machine.
 * @param {string[]} entries
 * @returns {string}
 */
export function missingFoldersNotice(entries) {
  return `More folders commands may read names ${entries.join(", ")}, which ${entries.length === 1 ? "is" : "are"} not on this machine or not an absolute path: nothing is opened for ${entries.length === 1 ? "it" : "them"}.`;
}

/** The launch record's limitation when the scan did not finish. */
export const SCAN_INCOMPLETE = "workdir_scan_incomplete";

/** How long one reading of the PATH's tools serves later launches, in milliseconds: as long as an environment scan. */
export const TOOLS_REUSE_MS = 60_000;

/** The private temporary folder of the environment, which TMPDIR names: inside it, so a sandbox lets it be written. */
export const PRIVATE_TMP = ".littlewhale/tmp";

/** The name of an environment's runtime folder in `/tmp`, before its hash. */
export const RUNTIME_FOLDER_PREFIX = "lw-run-";

/**
 * Hex digits of the environment's hash in its runtime folder's name: ten (40 bits) keep `/private/tmp/lw-run-…` at 29
 * characters, far below the 104-byte socket path limit, and make two environments sharing a name unlikely.
 */
export const RUNTIME_FOLDER_HASH_DIGITS = 10;

/**
 * The runtime folder of an environment: a short folder in `/tmp` for sockets and other IPC files, which
 * `XDG_RUNTIME_DIR` names to a launch. It depends only on the environment, so its launches share it; inside the
 * environment its path could pass the socket path limit, and a socket left there would stop the environment scan.
 * @param {string} environment  the environment's real path
 * @param {string} [base]  the folder it is made in
 * @returns {string}
 */
export function runtimeFolderPath(environment, base = "/tmp") {
  const hash = createHash("sha256").update(String(environment)).digest("hex").slice(0, RUNTIME_FOLDER_HASH_DIGITS);
  return `${base}/${RUNTIME_FOLDER_PREFIX}${hash}`;
}

/**
 * Why an existing runtime folder may not be used, or null: it must be a folder, not a link, and the current user's,
 * since anyone may have made that name in `/tmp` first.
 * @param {{ isSymbolicLink: () => boolean, isDirectory: () => boolean, uid: number }} stats  its `lstat`
 * @param {number} uid  the current user's id
 * @returns {string | null}
 */
export function runtimeFolderRefusal(stats, uid) {
  if (stats.isSymbolicLink()) return "it is a link";
  if (!stats.isDirectory()) return "it is not a folder";
  if (stats.uid !== uid) return "it belongs to another user";
  return null;
}

/** Each backend's name in a launch record, and what it cannot promise (Unsloth Studio's `LIMITATIONS`, reduced). */
export const BACKENDS = {
  "macos-seatbelt": { limitations: ["deprecated_undocumented_sbpl", "host_process_metadata_readable", "resource_limits_by_ulimit"] },
  bubblewrap: { limitations: ["untested_by_littlewhale", "proxy_not_enforced_in_namespace", "resource_limits_by_ulimit"] },
};

/** What a launch without OS isolation cannot promise. */
export const SOFTWARE_LIMITATIONS = ["no_filesystem_isolation", "no_process_isolation", "network_by_environment_only"];

/**
 * The fallback note added to a shell call's result when `os-preferred` found no backend (Unsloth Studio's text,
 * os_sandbox.py, with its tool names given as this engine's).
 */
export const FALLBACK_NOTE = "OS isolation is unavailable on this host. Commands still run, with software safeguards only and no OS isolation.";

/**
 * Sent to the model when a shell call is refused because the environment holds a host channel (Unsloth Studio's
 * `WorkdirUnsafeError` reasons, os_sandbox.py `_walk_for_host_channels`, as one sentence).
 * @param {string} reason  what the scan found, such as `contains a device or IPC node: /work/sock`
 * @returns {string}
 */
export function hostChannelText(reason) {
  return `this command was not run: the environment folder ${reason}. A socket, pipe, device, or mount in the folder would let a command reach past the sandbox. Remove it, then run the command again.`;
}

/** Sent to the model when it asks for wider sandbox access and the agent's escalation is off. */
export const ESCALATION_OFF = "sandbox_permissions and justification are not available: this agent's commands always run under the same sandbox. Run the command without them, inside the environment folder.";

/**
 * What DeepSeek Harness adds after a denial, for a command or a file tool's operation (packages/sandbox/sandbox/src/escalation.ts,
 * `escalationHintMarker`): the offer to ask the user for wider access, which an agent whose escalation is off has not.
 */
const ESCALATION_OFFER = /\[sandbox: escalation available — retry this exact (command|operation) once with sandbox_permissions[^\]]*\]/g;

/** What stands in its place for such an agent, after `[sandbox: file access denied under … mode]`, by what was denied. */
export const DENIED_FOR_GOOD = {
  command: "[sandbox: the error above names what commands may not do here; it stays refused. Files can be written in the environment folder and in $TMPDIR: use those, or go on without it]",
  operation: "[sandbox: this file may not be changed here; it stays refused. Write inside the environment folder, or go on without it]",
};

/**
 * A text without DeepSeek Harness's offer of wider access: what was refused stays refused.
 * @param {string} text
 * @returns {string}
 */
export function withoutOffer(text) {
  return text.replace(ESCALATION_OFFER, (_offer, subject) => DENIED_FOR_GOOD[subject]);
}

/**
 * Shown to the person asked to let a git command change the repository's `.git` folder (Kilo Code's
 * `sandbox_escalation` ask, worded as a sentence).
 * @param {string} command
 * @returns {string}
 */
export function gitAskText(command) {
  return `bash wants to change the git repository (.git is read-only in the sandbox): ${command}`;
}

/**
 * The backend a host offers, from its platform and what is installed.
 * @param {{ platform: string, has: (program: string) => boolean }} host
 * @returns {"macos-seatbelt" | "bubblewrap" | null}
 */
export function backendOf({ platform, has }) {
  if (platform === "darwin") return has("sandbox-exec") ? "macos-seatbelt" : null;
  if (platform === "linux") return has("bwrap") ? "bubblewrap" : null;
  return null;
}

/**
 * What one launch runs under.
 * @typedef {object} LaunchPlan
 * @property {"off" | "software" | "os" | "unavailable"} effective  `os`: confined by the backend; `unavailable`: refused
 * @property {boolean} isolated  confined by the backend
 * @property {boolean} fellBack  `os-preferred` found no backend and runs with software safeguards
 * @property {{ requested: string, effective: string, backend: string, limitations: string[] }} record
 */

/**
 * What a launch at a level runs under on a host.
 * @param {{ level: string, backend: string | null }} input
 * @returns {LaunchPlan}
 */
export function launchPlan({ level, backend }) {
  if (level === "off") return { effective: "off", isolated: false, fellBack: false, record: { requested: "off", effective: "off", backend: "none", limitations: ["security_restrictions_disabled"] } };
  if (level === "software") return { effective: "software", isolated: false, fellBack: false, record: { requested: "software", effective: "software", backend: "software-safeguards", limitations: SOFTWARE_LIMITATIONS } };
  if (backend) return { effective: "os", isolated: true, fellBack: false, record: { requested: level, effective: "os", backend, limitations: BACKENDS[backend]?.limitations ?? [] } };
  if (level === "os-required") return { effective: "unavailable", isolated: false, fellBack: false, record: { requested: level, effective: "unavailable", backend: "none", limitations: [] } };
  return { effective: "software", isolated: false, fellBack: true, record: { requested: level, effective: "software", backend: "software-safeguards", limitations: SOFTWARE_LIMITATIONS } };
}

/** Kilo Code's git subcommands that change a repository (`MUTATING`). */
export const GIT_MUTATING = new Set([
  "add", "am", "apply", "branch", "cherry-pick", "checkout", "clean", "clone", "commit", "fetch", "init", "merge", "mv", "pull", "push", "rebase", "reset",
  "restore", "rm", "switch", "update-index", "stash", "gc", "prune", "notes", "worktree", "submodule",
]);

/** Git options that take a value before the subcommand. */
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);

/**
 * Whether a command's words run a git subcommand that changes a repository.
 * @param {string[]} words  a simple command's words, as the shell-command-policy feature reads them
 * @returns {boolean}
 */
export function mutatesGit(words) {
  const at = words.findIndex((word) => word.split("/").at(-1) === "git");
  if (at < 0) return false;
  for (let index = at + 1; index < words.length; index++) {
    const word = words[index];
    if (GIT_VALUE_OPTIONS.has(word)) {
      index += 1;
      continue;
    }
    if (word.startsWith("-")) continue;
    return GIT_MUTATING.has(word);
  }
  return false;
}

/**
 * The words of each command a line runs, split simply on operators: for the git check when the shell-command-policy
 * feature, which reads a line properly, is not mounted.
 * @param {string} text
 * @returns {string[][]}
 */
export function roughCommands(text) {
  return String(text).split(/&&|\|\||[;|&\n]/).map((part) => part.trim().split(/\s+/).filter(Boolean)).filter((words) => words.length);
}
