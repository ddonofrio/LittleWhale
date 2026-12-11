// The risk classifier: whether a tool call is high-risk, as a plain function of the call and its tool's declaration
// (definition/arguments.mjs). A permission rule whose action is `classify` asks about a high-risk call and lets any
// other run. A shell command is high-risk when one of the commands it runs is (privilege, destruction, processes and
// power, persistence, accounts, firewalls and mounts, remote access, containers), takes a destructive flag (a
// recursive chmod, find -delete, curl -X DELETE, an upload), pipes a download into an interpreter, or names a
// credential path; a file tool when it names a credential path; an MCP tool by the verbs and nouns of its name; and
// a tool nothing declares fails closed. A tool declared read-only, or one that only acts inside the engine (plans,
// notes, other agents), is not high-risk. plugin.mjs provides it as a service.
//
// Ported, reduced, from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/tools.py:
// `_HIGH_RISK_COMMANDS`, `_HIGH_RISK_RECURSIVE_COMMANDS`, `_HIGH_RISK_FIND_FLAGS`, `_EXEC_FORWARD_FLAGS`,
// `_HIGH_RISK_FORWARDING_COMMANDS`, `_CURL_METHOD_FLAGS`, `_CURL_DESTRUCTIVE_METHODS`, `_CURL_UPLOAD_*`,
// `_WGET_*`, `_SYSCTL_WRITE_FLAGS`, `_PIPE_TO_INTERPRETER_RE`, `_SENSITIVE_PATH_RE`, `_AUTO_SAFE_WRAPPERS`, the MCP
// name regexes and `_AUTO_KNOWN_MCP_VERBS`, and `is_high_risk_tool_call`. Its Python classifier is not ported: the
// engine has no Python tool. Shell text is split on its operators outside quotes, not parsed.
import { commandsOfCall, pathsOfCall } from "../../definition/arguments.mjs";

/** Commands that are high-risk whatever their arguments (Unsloth Studio's `_HIGH_RISK_COMMANDS`). */
export const HIGH_RISK_COMMANDS = new Set([
  "sudo", "su", "doas", "pkexec", "rm", "rmdir", "shred", "dd", "wipefs", "fdisk", "parted", "blkdiscard", "chattr", "truncate", "del", "erase", "rd",
  "kill", "pkill", "killall", "taskkill", "tskill", "shutdown", "reboot", "halt", "poweroff", "setcap", "crontab", "at", "batch", "atrm", "systemctl",
  "service", "useradd", "userdel", "usermod", "groupadd", "groupdel", "groupmod", "adduser", "deluser", "addgroup", "delgroup", "gpasswd", "newusers",
  "chgpasswd", "passwd", "chpasswd", "visudo", "chsh", "iptables", "ip6tables", "nft", "ufw", "mount", "umount", "ssh", "slogin", "scp", "sftp", "telnet",
  "nc", "ncat", "netcat", "socat", "ftp", "tftp", "unlink", "format", "diskpart", "diskutil", "systemd-run", "schtasks", "reg", "sc", "launchctl", "chroot",
  "nsenter", "unshare", "docker", "podman", "nerdctl", "ctr", "crictl", "lxc", "machinectl", "kubectl",
]);

/** Commands that are high-risk only with a recursive flag (`chmod -R 777 .`). */
const RECURSIVE_COMMANDS = new Set(["chmod", "chown", "chgrp"]);

/** Commands that run the command they are given: what they run is classified too. */
const FORWARDING_COMMANDS = new Set(["xargs", "parallel", "watch", "strace", "ltrace", "ktrace", "dtruss", "perf", "valgrind"]);

/** find and fd flags that run a command per result. */
const EXEC_FLAGS = new Set(["-exec", "-execdir", "-ok", "-okdir", "--exec", "--exec-batch", "-x", "-X"]);

/** Wrappers that run the command after them unchanged (Unsloth Studio's `_AUTO_SAFE_WRAPPERS`), with the flags that take a value. */
const WRAPPERS = { env: [], command: [], builtin: [], exec: [], time: [], timeout: ["-s", "--signal", "-k", "--kill-after"], nice: ["-n", "--adjustment"], ionice: ["-c", "-n"], stdbuf: [], nohup: [], setsid: [] };

/** curl's method flags and the methods that change or remove what they name. */
const CURL_METHOD_FLAGS = new Set(["-X", "--request"]);
const DESTRUCTIVE_METHODS = new Set(["delete", "put", "patch"]);

/** curl's flags that upload data (the short ones may carry their value attached). */
const CURL_UPLOAD_LONG = new Set(["--data", "--data-ascii", "--data-binary", "--data-raw", "--data-urlencode", "--form", "--form-string", "--json", "--upload-file", "--config"]);
const CURL_UPLOAD_SHORT = new Set(["d", "F", "T", "K"]);

/** wget's flags that upload, or choose a method. */
const WGET_UPLOAD = new Set(["--post-data", "--post-file", "--body-data", "--body-file", "--config", "--execute"]);

/** sysctl's flags that write kernel parameters. */
const SYSCTL_WRITE = new Set(["-w", "--write", "-p", "--load", "--system"]);

/** A download piped straight into an interpreter. */
const PIPE_TO_INTERPRETER = /\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|ksh|fish|python[0-9.]*|node|ruby|perl|php)\b/;

/** Credential paths and system persistence hooks (Unsloth Studio's `_SENSITIVE_PATH_RE`, without its own server's files). */
export const SENSITIVE_PATH = new RegExp(
  [
    String.raw`(?:^|[/\\])\.(?:ssh|aws|azure|gnupg|docker|kube|config/gcloud|config/gh)(?:[/\\]|$)`,
    String.raw`|\.(?:netrc|npmrc|pypirc|git-credentials|env)(?:$|[/\\.\s'"])`,
    String.raw`|(?:^|[/\\\s'"=])\.(?:bashrc|bash_profile|bash_login|bash_logout|bash_aliases|profile|zshrc|zprofile|zshenv|zlogin|zlogout|kshrc|cshrc|tcshrc|login|xprofile|xinitrc|xsession)(?:$|[/\\\s'"])`,
    String.raw`|(?:^|[/\\])\.config[/\\](?:autostart|systemd[/\\]user|environment\.d)(?:[/\\]|$)`,
    String.raw`|id_rsa|id_ed25519|id_ecdsa|id_dsa`,
    String.raw`|(?:^|[/\\])\.?huggingface[/\\](?:token|stored_tokens)(?:$|[/\\.\s'"])`,
    String.raw`|credentials|/etc/(?:passwd|shadow|sudoers|ssh(?:[/\\]|$)|cron[^/\\]*(?:[/\\]|$)|profile\.d(?:[/\\]|$)|systemd(?:[/\\]|$)|ld\.so\.preload(?:$|[/\\.\s'"])|ld\.so\.conf|rc\.local|init\.d(?:[/\\]|$))`,
    String.raw`|/dev/(?:tcp|udp)/`,
    String.raw`|/(?:var/)?run/secrets(?:[/\\]|$)`,
    String.raw`|/proc/[^/\s'"]+/(?:task/[^/\s'"]+/)?(?:environ|cmdline|mem|maps|fd)\b`,
    String.raw`|\w[\w.-]*\.(?:pem|key)(?:$|[\s'"])`,
  ].join(""),
  "i",
);

/** MCP tool names: what a server's tool is called after `mcp__<server>__`. */
const MCP_PREFIX = "mcp__";
const MCP_EXEC = /(?:^|[_-])(?:exec|execute|run|eval|evaluate|spawn|invoke|launch|shell|bash|zsh|powershell|pwsh|terminal|subprocess|interpreter|python[0-9.]*|node|nodejs|deno|bun|ruby|perl|php|code|script|repl|sandbox|notebook)(?:[_-]|$)/i;
const MCP_EXEC_COMPOUND = /(?:^|[_-])(?:(?:execute|exec|run|eval|spawn|invoke|launch|start)(?:command|cmd|shell|script|code|process|program|bash|terminal|proc|task|job)|(?:command|cmd|shell|script|code|process|program|bash|terminal|proc|task|job)(?:execute|exec|run|eval|spawn|invoke|launch|start))(?:[_-]|$)/i;
const MCP_READ = /(?:^|[_-])(?:get|list|read|search|find|fetch|query|describe|show|view|inspect|status|info|count|exists|lookup|browse|preview|download|export|history|log|logs|diff|compare|summarize|summarise)(?:[_-]|$)/i;
const MCP_EXEC_VERB_ONLY = /(?:^|[_-])(?:exec|execute|run|eval|spawn|invoke|launch|shell|bash|zsh|powershell|pwsh|terminal|subprocess|interpreter)(?:[_-]|$)/i;
const MCP_DESTRUCTIVE = /(?:^|[_-])(?:delete|destroy|drop|purge|wipe|truncate|erase|remove|unlink|teardown|revoke|terminate|uninstall|clear|reset|empty|flush|prune|expire)(?:[_-]|$)/i;
const MCP_PRIVILEGE = /(?:^|[_-])(?:grant|authorize|authorise|elevate|escalate|impersonate|sudo|promote)(?:[_-]|$)/i;
const MCP_HIGH_IMPACT = /(?:^|[_-])(?:transfer|payout|payment|pay|charge|refund|wire|remit|withdraw|deposit|invoice|subscription|subscriptions|billing|publish|deploy|release)(?:[_-]|$)/i;
const MCP_SENSITIVE_NOUN = /(?:^|[_-])(?:secret|token|credential|password|passwd|passphrase|apikey|(?:api|access|private|secret|signing|encryption|auth|session)[_-]?keys?)s?(?:[_-]|$)/i;

/** The verbs an MCP tool's name may hold and run without asking (Unsloth Studio's `_AUTO_KNOWN_MCP_VERBS`, the part this port keeps). */
const MCP_KNOWN_VERBS = new Set([
  "get", "list", "read", "search", "find", "fetch", "query", "describe", "show", "view", "inspect", "status", "info", "count", "exists", "resolve", "lookup",
  "browse", "diff", "log", "logs", "history", "summarize", "summarise", "analyze", "analyse", "validate", "check", "test", "ping", "preview", "head", "stat",
  "download", "export", "render", "format", "parse", "compare", "explain", "select", "retrieve", "audit", "review", "monitor", "trace", "profile",
  "benchmark", "lint", "detect", "classify", "rank", "score", "predict", "infer", "evaluate", "create", "add", "insert", "update", "edit", "modify", "set",
  "put", "patch", "post", "send", "write", "append", "upload", "comment", "assign", "label", "tag", "move", "rename", "copy", "clone", "sync", "merge",
  "close", "reopen", "open", "start", "stop", "pause",
]);

/**
 * The commands a shell text runs, each as its words: split on `;`, `&&`, `||`, `|`, `&`, new lines, parentheses,
 * `$(` and backquotes outside quotes, with quotes removed from the words.
 * @param {string} text
 * @returns {string[][]}
 */
export function splitCommands(text) {
  const commands = [];
  let words = [];
  let word = "";
  let quote = null;
  let started = false;
  const endWord = () => {
    if (started) words.push(word);
    word = "";
    started = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && at + 1 < text.length) word += text[++at];
      else word += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === "\\" && at + 1 < text.length) {
      word += text[++at];
      started = true;
    } else if (/\s/.test(char) && char !== "\n") endWord();
    else if (";&|\n()`".includes(char)) endCommand();
    else if (char === "$" && text[at + 1] === "(") {
      endCommand();
      at++;
    } else {
      word += char;
      started = true;
    }
  }
  endCommand();
  return commands;
}

/** A command word's program name: its last path part, without `.exe`. */
function programOf(word) {
  return word.split(/[\\/]/).at(-1).replace(/\.exe$/i, "").toLowerCase();
}

/** The words of a command after its variable assignments and the wrappers that run it unchanged. */
function unwrap(words) {
  let rest = words;
  while (rest.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0])) {
      rest = rest.slice(1);
      continue;
    }
    const wrapper = WRAPPERS[programOf(rest[0])];
    if (!wrapper) break;
    rest = rest.slice(1);
    while (rest.length && rest[0].startsWith("-")) rest = rest.slice(wrapper.includes(rest[0]) ? 2 : 1);
    if (programOf(words[0]) === "timeout" && rest.length && /^\d/.test(rest[0])) rest = rest.slice(1);
  }
  return rest;
}

/**
 * Whether one command, as its words, is high-risk.
 * @param {string[]} words
 * @param {number} [depth]  how deep in forwarded commands this is
 * @returns {boolean}
 */
export function wordsAreHighRisk(words, depth = 0) {
  if (depth > 8) return true;
  const rest = unwrap(words);
  if (!rest.length) return false;
  const program = programOf(rest[0]);
  const args = rest.slice(1);
  if (HIGH_RISK_COMMANDS.has(program) || program.startsWith("mkfs")) return true;
  if (RECURSIVE_COMMANDS.has(program)) return args.some((arg) => arg === "--recursive" || /^-[A-Za-z]*R/.test(arg));
  if (program === "sysctl") return args.some((arg) => SYSCTL_WRITE.has(arg));
  if (program === "find" || program === "fd") {
    if (args.includes("-delete")) return true;
    const at = args.findIndex((arg) => EXEC_FLAGS.has(arg) || /^--exec(?:-batch)?=/.test(arg));
    if (at < 0) return false;
    const attached = args[at].includes("=") ? [args[at].split("=").slice(1).join("=")] : [];
    const forwarded = [...attached, ...args.slice(at + 1)];
    const end = forwarded.findIndex((arg) => arg === ";" || arg === "+" || arg === "{}");
    return wordsAreHighRisk(end < 0 ? forwarded : forwarded.slice(0, end), depth + 1);
  }
  if (FORWARDING_COMMANDS.has(program)) {
    const at = args.findIndex((arg) => !arg.startsWith("-"));
    return at >= 0 && wordsAreHighRisk(args.slice(at), depth + 1);
  }
  if (program === "curl") {
    for (let at = 0; at < args.length; at++) {
      const arg = args[at];
      if (CURL_METHOD_FLAGS.has(arg) && DESTRUCTIVE_METHODS.has(String(args[at + 1]).toLowerCase())) return true;
      if (/^-X/.test(arg) && DESTRUCTIVE_METHODS.has(arg.slice(2).toLowerCase())) return true;
      if (/^--request=/.test(arg) && DESTRUCTIVE_METHODS.has(arg.split("=")[1].toLowerCase())) return true;
      if (CURL_UPLOAD_LONG.has(arg.split("=")[0])) return true;
      if (/^-[A-Za-z]+$/.test(arg) && !arg.startsWith("--") && CURL_UPLOAD_SHORT.has(arg[1])) return true;
    }
    return false;
  }
  if (program === "wget") {
    for (let at = 0; at < args.length; at++) {
      const [flag, value] = args[at].split("=");
      if (WGET_UPLOAD.has(flag)) return true;
      if (flag === "--method" && DESTRUCTIVE_METHODS.has(String(value ?? args[at + 1]).toLowerCase())) return true;
    }
    return false;
  }
  return false;
}

/**
 * Whether a shell command is high-risk.
 * @param {string} command
 * @returns {boolean}
 */
export function commandIsHighRisk(command) {
  if (PIPE_TO_INTERPRETER.test(command) && /\b(?:curl|wget)\b/.test(command)) return true;
  if (SENSITIVE_PATH.test(command)) return true;
  return splitCommands(command).some((words) => wordsAreHighRisk(words));
}

/**
 * Whether an MCP tool, by the name its server gives it and its arguments, is high-risk.
 * @param {string} name  `mcp__<server>__<tool>`
 * @param {Record<string, unknown>} args
 * @returns {boolean}
 */
export function mcpIsHighRisk(name, args = {}) {
  const tool = name.split("__").slice(2).join("__").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/(?<=[a-z0-9])(?=[A-Z])/g, "_");
  const reads = MCP_READ.test(tool);
  if (MCP_EXEC_COMPOUND.test(tool)) return true;
  if (MCP_EXEC.test(tool) && !(reads && !MCP_EXEC_VERB_ONLY.test(tool))) return true;
  if (MCP_DESTRUCTIVE.test(tool) || MCP_PRIVILEGE.test(tool)) return true;
  if (MCP_HIGH_IMPACT.test(tool) && !reads) return true;
  if (MCP_SENSITIVE_NOUN.test(tool)) return true;
  if (SENSITIVE_PATH.test(JSON.stringify(args ?? {}))) return true;
  return !tool.toLowerCase().split(/[_-]+/).some((part) => part && (MCP_KNOWN_VERBS.has(part) || ((part.startsWith("un") || part.startsWith("re")) && MCP_KNOWN_VERBS.has(part.slice(2)))));
}

/**
 * Whether a tool call is high-risk.
 * @param {object} input
 * @param {string} input.tool
 * @param {Record<string, unknown>} input.args
 * @param {{ paths?: unknown[], urls?: string[], commands?: string[], readOnly?: boolean } | undefined} input.declaration  undefined for a tool no family declares
 * @returns {boolean}
 */
export function isHighRisk({ tool, args = {}, declaration }) {
  if (tool.startsWith(MCP_PREFIX)) return mcpIsHighRisk(tool, args);
  // A tool nothing declares fails closed.
  if (!declaration) return true;
  if (pathsOfCall(declaration, args).some((path) => SENSITIVE_PATH.test(path))) return true;
  if (declaration.readOnly) return false;
  const commands = commandsOfCall(declaration, args);
  return commands.some(commandIsHighRisk);
}
