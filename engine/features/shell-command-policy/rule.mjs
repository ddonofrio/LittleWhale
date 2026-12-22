// The shell command blocklist: which commands a shell call may not run, as plain functions of the commands the call
// runs (parse.mjs), the list in force, and whether the call runs under OS isolation. A blocked command refuses the
// whole call with a sentence naming it; a lone plain `rm` of named files asks instead, and any other `rm` is refused
// with the sentence that says what an approved `rm` may be. Code screening of `python -c` is screen.mjs's.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/tools.py:
// `_BLOCKED_COMMANDS_COMMON`, `_BLOCKED_COMMANDS_WIN`, `_OS_SANDBOX_CONTAINED_COMMANDS`, the approved plain-rm form
// (`_APPROVED_RM_SHELL_CHARS`, `_APPROVED_RM_SHORT_OPTION_RE`, `_APPROVED_RM_LONG_OPTIONS`), and the texts.
import { parseShell } from "./parse.mjs";

/** Unsloth Studio's blocked commands on every platform (`_BLOCKED_COMMANDS_COMMON`). */
export const UNSLOTH_BLOCKED_COMMANDS = [
  "rm", "dd", "chmod", "chown", "mkfs", "mount", "umount", "fdisk", "sudo", "su", "doas", "pkexec", "shutdown", "reboot", "halt", "poweroff", "kill",
  "killall", "pkill", "passwd", "curl", "wget", "nc", "ncat", "netcat", "socat", "ssh", "slogin", "scp", "sftp", "rsync", "eval", "source", ".",
];

/** Unsloth Studio's further blocked commands on Windows (`_BLOCKED_COMMANDS_WIN`). */
export const UNSLOTH_BLOCKED_WINDOWS = ["rmdir", "takeown", "icacls", "runas", "powershell", "pwsh"];

/**
 * Blocked commands an OS sandbox contains, allowed when the call runs isolated (`_OS_SANDBOX_CONTAINED_COMMANDS`):
 * on macOS Seatbelt hides the process list, so pkill and killall would only fail there and stay blocked.
 * @param {string} [platform]
 * @returns {string[]}
 */
export function containedCommands(platform = process.platform) {
  const contained = ["curl", "wget", "kill", "pkill", "killall", "source", ".", "chmod"];
  return platform === "darwin" ? contained.filter((name) => name !== "pkill" && name !== "killall") : contained;
}

/**
 * Listed commands whose whole effect an OS sandbox decides: what they delete, write, or change is inside the folder or
 * refused, and what they reach is what the harness lets commands reach. Under `uncontained` they run isolated.
 */
const DECIDED_BY_SANDBOX = ["rm", "dd", "chmod", "chown", "curl", "wget", "nc", "ncat", "netcat", "socat", "ssh", "slogin", "scp", "sftp", "rsync", "eval", "source", "."];

/** Listed commands that stop processes: decided by the sandbox where a call can signal the run's own alone. */
const STOP_PROCESSES = ["kill", "pkill", "killall"];

/** The choices of `commandBlocklist`. */
export const BLOCKLIST_MODES = ["off", "uncontained", "when-unisolated", "always"];

/**
 * What the model is told of a command that stays refused under `uncontained`: why, and what to do instead. By the
 * reason, with the commands it holds for.
 */
const STAYS_REFUSED = [
  { names: ["sudo", "su", "doas", "pkexec", "passwd"], text: (name) => `${name} needs administrator rights, which commands do not have here. Run the command without it, and install into the project folder.` },
  { names: ["open", "osascript"], text: (name) => `${name} would act on the user's own screen. Look at a page with your browser tool, if you have one, and at a file by reading it.` },
  { names: ["shutdown", "reboot", "halt", "poweroff", "mount", "umount", "mkfs", "fdisk", "launchctl"], text: (name) => `${name} acts on the user's whole computer. Leave it out and run the rest.` },
];

/**
 * Sent to the model when a call runs a command that stays refused under `uncontained`: one sentence for each reason.
 * @param {string[]} names
 * @returns {string}
 */
export function staysRefusedText(names) {
  const known = STAYS_REFUSED.map(({ names: held, text }) => ({ text, found: names.filter((name) => held.includes(name)) })).filter(({ found }) => found.length);
  const rest = names.filter((name) => !STAYS_REFUSED.some(({ names: held }) => held.includes(name)));
  const lines = [...known.map(({ text, found }) => text(found.join(", "))), ...(rest.length ? [`${rest.join(", ")} may not be run in this harness. Leave it out and run the rest.`] : [])];
  return `Nothing of this command was run: ${lines.join(" ")}`;
}

/**
 * Sent to the model when a call runs a blocked command (Unsloth Studio's text).
 * @param {string[]} names
 * @returns {string}
 */
export function blockedText(names) {
  return `Blocked command(s) for safety: ${[...new Set(names)].sort().join(", ")}`;
}

/** Sent to the model when a call runs `rm` in any form but one plain `rm` of named files (`_APPROVED_RM_REFUSED`). */
export const PLAIN_RM_REFUSED =
  "Blocked command(s) for safety: rm. Approval allows only one plain rm naming each file, e.g. rm notes.txt old.log. Recursive deletion (-r, -R, -rf, --recursive) is never allowed, nor are globs, pipes, xargs, chained commands or $ expansion.";

/**
 * Shown to the person asked to approve a plain `rm`.
 * @param {string[]} files
 * @returns {string}
 */
export function plainRmAskText(files) {
  return `bash wants to delete ${files.join(", ")}.`;
}

/** Characters that keep an `rm` from being plain: any shell syntax (`_APPROVED_RM_SHELL_CHARS`). */
const RM_SHELL_CHARS = new Set(";&|<>()$`\\{}*?[]!#%^\n\r");

/** The short options a plain `rm` may take (`_APPROVED_RM_SHORT_OPTION_RE`): no -i, since stdin is empty. */
const RM_SHORT_OPTION = /^-[fvd]+$/;

/** The long options a plain `rm` may take (`_APPROVED_RM_LONG_OPTIONS`). */
const RM_LONG_OPTIONS = new Set(["--force", "--verbose", "--dir", "--interactive=never"]);

/**
 * The files a command line deletes when it is one plain `rm` naming them, else null.
 * @param {string} text
 * @returns {string[] | null}
 */
export function plainRmFiles(text) {
  const line = String(text).trim();
  if ([...line].some((ch) => RM_SHELL_CHARS.has(ch))) return null;
  const words = line.split(/\s+/).filter(Boolean);
  if (words[0] !== "rm") return null;
  const files = [];
  let options = true;
  for (const word of words.slice(1)) {
    if (options && word === "--") {
      options = false;
      continue;
    }
    if (options && word.startsWith("-")) {
      if (!RM_SHORT_OPTION.test(word) && !RM_LONG_OPTIONS.has(word)) return null;
      continue;
    }
    if (/['"]/.test(word)) return null;
    files.push(word);
  }
  return files.length ? files : null;
}

/**
 * Whether a glob in a command's name can name a blocked command (`r?` can be `rm`).
 * @param {string} name
 * @param {Set<string>} blocked
 * @returns {string[]}  the blocked names it can be
 */
function globHits(name, blocked) {
  const pattern = new RegExp(`^${name.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\[!/g, "[^")}$`);
  return [...blocked].filter((entry) => pattern.test(entry));
}

/**
 * The blocked commands a command line runs.
 * @param {string} text
 * @param {Iterable<string>} blocked
 * @returns {string[]}  sorted, each once
 */
export function blockedNames(text, blocked) {
  const set = new Set(blocked);
  const hits = new Set();
  for (const command of parseShell(text).commands) {
    command.names.forEach((name, index) => {
      // `.` runs a file only at command position.
      if (name === "." && (index > 0 || command.words[0] !== ".")) return;
      if (set.has(name)) hits.add(name);
      else if (index === 0 && command.glob) globHits(name, set).forEach((hit) => hits.add(hit));
    });
  }
  return [...hits].sort();
}

/**
 * The blocked commands in force for one call: none when the blocklist is off; all under `always`, and in a call that
 * does not run isolated. In one that does, those an OS sandbox does not contain: under `when-unisolated` as Unsloth
 * Studio counts them, under `uncontained` by what the sandbox decides.
 * @param {{ mode: string, blocked: string[], isolated: boolean, signalsConfined?: boolean, platform?: string }} input  signalsConfined:
 *   the call can signal the run's own processes alone
 * @returns {string[]}
 */
export function blockedInForce({ mode, blocked, isolated, signalsConfined = false, platform = process.platform }) {
  if (mode === "off") return [];
  if (mode === "always" || !isolated) return [...blocked];
  const contained = new Set(mode === "uncontained" ? [...DECIDED_BY_SANDBOX, ...(signalsConfined ? STOP_PROCESSES : [])] : containedCommands(platform));
  return blocked.filter((name) => !contained.has(name));
}

/**
 * What to do with a shell call under the blocklist.
 * @param {{ commands: string[], mode: string, blocked: string[], isolated: boolean, signalsConfined?: boolean, platform?: string }} input  commands: the texts the call gives its shell
 * @returns {{ kind: "allow" } | { kind: "deny", reason: string, names: string[] } | { kind: "ask", reason: string, files: string[] }}
 */
export function decideBlocklist({ commands, mode, blocked, isolated, signalsConfined = false, platform = process.platform }) {
  const inForce = blockedInForce({ mode, blocked, isolated, signalsConfined, platform });
  if (!inForce.length) return { kind: "allow" };
  const names = [...new Set(commands.flatMap((text) => blockedNames(text, inForce)))].sort();
  if (!names.length) return { kind: "allow" };
  if (mode === "uncontained" && isolated) return { kind: "deny", reason: staysRefusedText(names), names };
  if (names.length === 1 && names[0] === "rm") {
    const files = commands.length === 1 ? plainRmFiles(commands[0]) : null;
    if (files) return { kind: "ask", reason: plainRmAskText(files), files };
    return { kind: "deny", reason: PLAIN_RM_REFUSED, names };
  }
  return { kind: "deny", reason: blockedText(names), names };
}
