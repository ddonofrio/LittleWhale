// What the processes an agent's tools start get: their environment variables and their resource limits, as plain
// functions. `childEnvironment` builds the variables a launch sets, keeps, and removes; `limitPrelude` is the shell
// text that sets the limits, the file mode mask, and runs the command. Under the allowlist HOME is a folder of its
// own in the engine's folder of the environment (`privateHomeOf`), so programs' own files stay out of the project; the
// plugin makes it. Credential-shaped variables (by name, prefix,
// marker, or a value with a password in it) never pass, under either choice. The os-sandbox feature's launcher
// applies both to every launch.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/tools.py: `_build_safe_env`,
// `_BYPASS_ENV_SECRET_NAMES`, `_BYPASS_ENV_SECRET_PREFIXES`, `_BYPASS_ENV_SECRET_MARKERS`, `_BYPASS_ENV_KEEP_NAMES`,
// `_URL_USERINFO_RE`, `_SECRET_VALUE_RE`, `_BYPASS_ENV_CRED_LOCATION_NAMES`, and the resource limits; with DeepSeek
// Harness's (MIT) `SENSITIVE_ENV_PATTERN` (packages/subprocess/subprocess/src/index.ts) and its terminal overrides
// (packages/shell/bash-local/src/index.ts `ENV_OVERRIDES`).

/** The choices of `childEnvironment`. */
export const CHILD_ENVIRONMENTS = ["scrubbed-parent", "allowlist"];

/** Credential variables dropped by exact name (Unsloth Studio's `_BYPASS_ENV_SECRET_NAMES`). */
export const SECRET_NAMES = new Set([
  "HF_TOKEN", "HF_HUB_TOKEN", "HUGGING_FACE_HUB_TOKEN", "HUGGINGFACE_TOKEN", "HUGGINGFACEHUB_API_TOKEN", "WANDB_API_KEY", "GH_TOKEN", "GITHUB_TOKEN",
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "REPLICATE_API_TOKEN", "COHERE_API_KEY",
  "MISTRAL_API_KEY", "NGC_API_KEY", "KAGGLE_KEY", "MYSQL_PWD", "LD_PRELOAD", "SSH_AUTH_SOCK", "SSH_AGENT_PID", "GPG_AGENT_INFO", "GNUPGHOME", "KUBECONFIG",
  "DOCKER_HOST",
]);

/** Credential variables dropped by prefix (`_BYPASS_ENV_SECRET_PREFIXES`). */
export const SECRET_PREFIXES = ["AWS_", "AZURE_", "GOOGLE_", "GCP_", "GCLOUD_", "DYLD_"];

/** Credential variables dropped by a marker in the name (`_BYPASS_ENV_SECRET_MARKERS`), with DeepSeek Harness's `KEY`. */
export const SECRET_MARKERS = ["TOKEN", "API_KEY", "APIKEY", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "PRIVATE_KEY", "AUTH", "CONNSTR", "CONNECTIONSTRING", "KEY"];

/** Names that look secret and are kept: hardening flags (`_BYPASS_ENV_KEEP_NAMES`), and the author git gives a commit. */
export const KEEP_NAMES = new Set(["AWS_EC2_METADATA_DISABLED", "AWS_EC2_METADATA_V1_DISABLED", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_AUTHOR_DATE"]);

/** Variables that point programs at the real home's credentials (`_BYPASS_ENV_CRED_LOCATION_NAMES`). */
export const CREDENTIAL_LOCATIONS = new Set([
  "HF_HOME", "HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "HF_XET_CACHE", "TRANSFORMERS_CACHE", "HF_DATASETS_CACHE", "HF_ASSETS_CACHE", "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME", "XDG_DATA_HOME", "NETRC", "PGPASSFILE", "BOTO_CONFIG", "PIP_CONFIG_FILE", "CLOUDSDK_CONFIG", "KAGGLE_CONFIG_DIR", "DOCKER_CONFIG",
  "WANDB_DIR", "WANDB_CONFIG_DIR", "WANDB_CACHE_DIR", "NPM_CONFIG_USERCONFIG", "NPM_CONFIG_GLOBALCONFIG", "YARN_RC_FILENAME", "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM", "CARGO_HOME", "RCLONE_CONFIG", "GIT_ASKPASS", "SSH_ASKPASS", "BASH_ENV", "HOMEDRIVE", "HOMEPATH",
]);

/** A URL with a user (and perhaps a password) in it (`_URL_USERINFO_RE`). */
const URL_USERINFO = /:\/\/[^/\s@]+@/;

/** A connection string's credential field (`_SECRET_VALUE_RE`). */
const SECRET_VALUE = /(?:password|pwd|accountkey|accesskey)\s*=\s*[^\s;]/i;

/** The variables the allowlist passes from the runtime's own environment, when set. */
export const PASSED_NAMES = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "USER", "LOGNAME", "SHELL", "VIRTUAL_ENV", "SystemRoot"];

/**
 * The home folder of an allowlist launch, inside the engine's own folder of the environment (beside TMPDIR's
 * `.littlewhale/tmp`): programs keep their files in HOME (npm's `.npm`, macOS's `Library`, git's `.gitconfig`), and
 * there they stay out of the project, which the engine's folder is not part of.
 */
export const PRIVATE_HOME = ".littlewhale/home";

/**
 * The home folder an allowlist launch gets in an environment.
 * @param {string} environment  the environment folder
 * @returns {string}
 */
export function privateHomeOf(environment) {
  return `${environment}/${PRIVATE_HOME}`;
}

/**
 * Whether a choice's launches need the private home folder made: only the allowlist sets HOME.
 * @param {string} mode  `scrubbed-parent` or `allowlist`
 * @returns {boolean}
 */
export function needsPrivateHome(mode) {
  return mode === "allowlist";
}

/**
 * The standard variable naming a user's private folder for sockets and other IPC files (the XDG Base Directory
 * specification's `XDG_RUNTIME_DIR`): the launcher's runtime folder for the environment, never the parent's own.
 */
export const RUNTIME_VARIABLE = "XDG_RUNTIME_DIR";

/**
 * Variables every launch sets: a terminal that draws nothing (DeepSeek Harness's `ENV_OVERRIDES`) and Python's
 * output settings (Unsloth Studio's `_build_safe_env`).
 */
export const FIXED_VARIABLES = { TERM: "dumb", NO_COLOR: "1", PAGER: "cat", GIT_PAGER: "cat", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", MPLBACKEND: "Agg" };

/**
 * What sends "install it for everyone" (`npm install -g`, `pnpm add -g`, `pip install`, `gem install`) into a home folder, whose
 * programs the PATH then finds first: by default these write beside the tool itself, which a sandbox refuses. pip is
 * told that a Python kept by a package manager (Homebrew's) may take packages too, since they do not go into it.
 * @param {string} home
 * @param {string} path  the PATH without them
 * @returns {Record<string, string>}
 */
export function installVariables(home, path) {
  const own = `${home}/.local`;
  const gems = `${own}/share/gem`;
  const pnpm = `${own}/share/pnpm`;
  return {
    npm_config_prefix: own,
    PYTHONUSERBASE: own,
    PIP_BREAK_SYSTEM_PACKAGES: "1",
    GEM_HOME: gems,
    PNPM_HOME: pnpm,
    PATH: [`${own}/bin`, `${gems}/bin`, `${pnpm}/bin`, pnpm, `${home}/.cargo/bin`, `${home}/go/bin`, path].filter(Boolean).join(":"),
  };
}

/**
 * Whether a variable's name says it holds a credential.
 * @param {string} name
 * @returns {boolean}
 */
export function isSecretName(name) {
  const upper = String(name).toUpperCase();
  if (KEEP_NAMES.has(upper)) return false;
  if (SECRET_NAMES.has(upper)) return true;
  if (SECRET_PREFIXES.some((prefix) => upper.startsWith(prefix))) return true;
  return SECRET_MARKERS.some((marker) => upper.includes(marker));
}

/**
 * Whether a variable's value holds a credential, whatever its name: a URL with a user, or a password field.
 * @param {string} value
 * @returns {boolean}
 */
export function isSecretValue(value) {
  return Boolean(value) && (URL_USERINFO.test(value) || SECRET_VALUE.test(value));
}

/**
 * Whether a variable never reaches a child: a credential by name or value, or a pointer to the real home's credentials.
 * @param {string} name
 * @param {string} value
 * @returns {boolean}
 */
export function isWithheld(name, value) {
  return isSecretName(name) || isSecretValue(value) || CREDENTIAL_LOCATIONS.has(String(name).toUpperCase());
}

/**
 * One `extraEnv` entry, `NAME=value`, read; null when it is not one.
 * @param {string} entry
 * @returns {{ name: string, value: string } | null}
 */
export function parseExtra(entry) {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(String(entry));
  return match ? { name: match[1], value: match[2] } : null;
}

/**
 * What one launch's environment is.
 * @typedef {object} LaunchEnvironment
 * @property {boolean} clear  start from nothing (the allowlist) instead of the variables the process already has
 * @property {Record<string, string>} set
 * @property {string[]} unset  names removed from what the process already has
 */

/**
 * The environment of one launch.
 * @param {object} input
 * @param {string} input.mode  `scrubbed-parent` or `allowlist`
 * @param {Record<string, string | undefined>} input.parent  the runtime's own variables, which a child would inherit
 * @param {string} input.environment  the environment folder: HOME under the allowlist is its `.littlewhale/home`
 * @param {string} input.tmp  the private temporary folder: TMPDIR under both
 * @param {string | null} [input.runtime]  the environment's runtime folder: XDG_RUNTIME_DIR under both; without one,
 *   the parent's own XDG_RUNTIME_DIR does not pass either
 * @param {Record<string, string>} [input.variables]  what the one who opened the node gives every command of it
 * @param {string[]} [input.extraEnv]  `NAME=value` entries; a credential-shaped one is left out
 * @param {Record<string, string>} [input.facts]  DeepSeek Harness's `DSH_*` facts for this call
 * @param {boolean} [input.ownInstalls]  under the allowlist, global installs go to its home (`installVariables`)
 * @param {Record<string, string>} [input.network]  the proxy variables of the network-egress feature
 * @returns {LaunchEnvironment}
 */
export function childEnvironment({ mode, parent, environment, tmp, runtime = null, variables = {}, extraEnv = [], facts = {}, ownInstalls = false, network = {} }) {
  const extras = Object.fromEntries(extraEnv.map(parseExtra).filter((entry) => entry && !isWithheld(entry.name, entry.value)).map(({ name, value }) => [name, value]));
  const own = runtime ? { [RUNTIME_VARIABLE]: runtime } : {};
  if (mode === "allowlist") {
    const passed = Object.fromEntries(PASSED_NAMES.filter((name) => typeof parent[name] === "string").map((name) => [name, parent[name]]));
    return {
      clear: true,
      set: { ...passed, LANG: parent.LANG ?? "C.UTF-8", HOME: privateHomeOf(environment), TMPDIR: tmp, ...FIXED_VARIABLES, ...(ownInstalls ? installVariables(privateHomeOf(environment), passed.PATH) : {}), ...variables, ...facts, ...network, ...extras, ...own },
      unset: [],
    };
  }
  const unset = Object.entries(parent).filter(([name, value]) => typeof value === "string" && (isSecretName(name) || isSecretValue(value) || (name === RUNTIME_VARIABLE && !runtime))).map(([name]) => name);
  return { clear: false, set: { TMPDIR: tmp, ...variables, ...network, ...extras, ...own }, unset: unset.sort() };
}

/**
 * The resource limits of a launch; null is no limit.
 * @typedef {object} Limits
 * @property {number | null} memoryLimitGb
 * @property {number | null} fileSizeLimitMb
 * @property {number | null} maxProcesses
 * @property {number | null} cpuSeconds
 * @property {number | null} openFiles
 */

/**
 * The `ulimit` flag of each limit, the unit it counts in bash, and the platforms it works on: the address-space limit
 * works on Linux only (Unsloth Studio: "RLIMIT_AS only works on Linux").
 */
const ULIMITS = [
  { key: "memoryLimitGb", flag: "-v", scale: 1024 * 1024, platforms: ["linux"] },
  { key: "fileSizeLimitMb", flag: "-f", scale: 1024 },
  { key: "cpuSeconds", flag: "-t", scale: 1 },
  { key: "openFiles", flag: "-n", scale: 1 },
  // Last: once it is set, the prelude may not be able to start the subshell that reads a hard limit.
  { key: "maxProcesses", flag: "-u", scale: 1 },
];

/**
 * The limits a platform cannot enforce, by option id.
 * @param {Limits} limits
 * @param {string} [platform]
 * @returns {string[]}
 */
export function unenforcedLimits(limits, platform = process.platform) {
  return ULIMITS.filter(({ key, platforms }) => limits[key] != null && platforms && !platforms.includes(platform)).map(({ key }) => key);
}

/**
 * Bash text that sets a launch's limits (each lowered to the hard limit the process already has, as Unsloth Studio
 * clamps them), sets the file mode mask, and runs the command given as its arguments.
 * @param {Limits} limits
 * @param {string} [platform]
 * @returns {string}
 */
export function limitPrelude(limits, platform = process.platform) {
  const lines = ['lw_limit() { h=$(ulimit -H "$1"); if [ "$h" != unlimited ] && [ "$2" -gt "$h" ]; then ulimit "$1" "$h"; else ulimit "$1" "$2"; fi; }'];
  for (const { key, flag, scale, platforms } of ULIMITS) {
    const value = limits[key];
    if (value == null || (platforms && !platforms.includes(platform))) continue;
    lines.push(`lw_limit ${flag} ${Math.round(value * scale)} 2>/dev/null`);
  }
  lines.push("umask 077", 'exec "$@"');
  return lines.join("\n");
}

/**
 * The note added to a command's result when one of its processes was stopped by a limit, or null.
 * @param {{ signal?: string | null, exitCode?: number | null, text: string }} result
 * @param {Limits} limits
 * @returns {string | null}
 */
export function limitNote({ signal, exitCode, text }, limits) {
  if (limits.cpuSeconds != null && (signal === "SIGXCPU" || exitCode === 152 || /CPU time limit exceeded/.test(text))) {
    return `[the command was stopped: it used more than ${limits.cpuSeconds} seconds of CPU time, this agent's limit]`;
  }
  if (limits.fileSizeLimitMb != null && (signal === "SIGXFSZ" || exitCode === 153 || /File ?size limit exceeded/i.test(text))) {
    return `[a process was stopped: it wrote a file larger than ${limits.fileSizeLimitMb} MB, this agent's limit]`;
  }
  return null;
}
