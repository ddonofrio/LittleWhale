// The permission rule table: what a tool call may do without asking, must ask about, and may never do, as plain
// functions of the call, its tool's declaration (definition/arguments.mjs), and the tables in force. A rule is
// `{ permission, pattern, action }`; the tables are flattened (the mode's base table, the agent's rules, the
// rules of the ignore files) and the last rule whose permission and pattern both match decides; no match asks. A
// call is decided for each thing it names (its paths, else its addresses, else its commands, else `*`), and the
// strictest decision wins. Saved approvals let a call through unless a rule denies it; sensitive paths always ask.
// plugin.mjs applies it.
//
// Ported from Kilo Code (MIT, commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9): the wildcard
// (packages/core/src/util/wildcard.ts `match`), the evaluation (packages/core/src/permission.ts `evaluate`,
// `ignoresCase`), the aliases and tool hiding (packages/opencode/src/permission/index.ts), the denial text
// (packages/core/src/v1/permission.ts `DeniedError`), and the ignore file's migration to rules
// (packages/opencode/src/kilocode/permission/*). Shell commands are matched on their whole text, or, given the
// shell-command-policy feature's reader (`split`), each command they run on its own.
import { isAbsolute, relative, resolve, sep } from "node:path";
import { callAsDeclared, commandsOfCall, pathsOfCall, urlsOfCall } from "../../definition/arguments.mjs";

/** The actions a rule may take. `classify` lets the risk classifier decide between allow and ask. */
export const ACTIONS = ["allow", "ask", "deny", "classify"];

/**
 * An action only the `off` mode's base table uses: allow when the shell runs under OS isolation, classify
 * otherwise (Unsloth Studio's `off_mode_still_gates`).
 */
export const CLASSIFY_IF_UNISOLATED = "classify-if-unisolated";

/** How strict each action is: the strictest decision over a call's subjects wins. */
const STRICTNESS = { allow: 0, classify: 1, [CLASSIFY_IF_UNISOLATED]: 1, ask: 2, deny: 3 };

/** Tools that share a permission, as Kilo Code maps them: every file change is `edit`, both shells are `bash`, MCP resources are `read`. */
export const ALIASES = { write: "edit", apply_patch: "edit", edit: "edit", pwsh: "bash", read_mcp_resource: "read", list_mcp_resources: "read", list_mcp_resource_templates: "read" };

/** Permissions whose subjects are file paths, which match without case on macOS (Kilo Code `pathActions`). */
const PATH_PERMISSIONS = ["external_directory", "read", "edit"];

/**
 * Sent to the model when a rule denies a call (Kilo Code's `DeniedError`, packages/core/src/v1/permission.ts).
 * @param {{ permission: string, pattern: string, action: string }[]} rules  the denying rules that matched
 * @returns {string}
 */
export function deniedText(rules) {
  return `The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules ${JSON.stringify(rules)}`;
}

/**
 * Shown to the person asked to approve a call a rule asks about.
 * @param {string} tool
 * @param {string[]} patterns
 * @returns {string}
 */
export function askText(tool, patterns) {
  const named = patterns.filter((pattern) => pattern !== "*");
  return named.length ? `${tool} needs approval for ${named.join(", ")}.` : `${tool} needs approval.`;
}

/**
 * Shown to the person asked to approve a call the risk classifier judged high-risk.
 * @param {string} tool
 * @param {string[]} patterns
 * @returns {string}
 */
export function riskText(tool, patterns) {
  const named = patterns.filter((pattern) => pattern !== "*");
  return named.length ? `${tool} was judged high-risk: ${named.join(", ")}.` : `${tool} was judged high-risk.`;
}

/**
 * Whether a text matches a wildcard pattern: `*` is any text (across `/` and spaces), `?` one character, anchored at
 * both ends; a trailing ` *` is optional (`ls *` matches `ls`); `\` reads as `/`. Kilo Code's `Wildcard.match`.
 * @param {string} input
 * @param {string} pattern
 * @param {boolean} [ignoreCase]
 * @returns {boolean}
 */
export function wildcardMatch(input, pattern, ignoreCase = false) {
  const normalized = String(input).replaceAll("\\", "/");
  let escaped = String(pattern)
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  if (escaped.endsWith(" .*")) escaped = `${escaped.slice(0, -3)}( .*)?`;
  return new RegExp(`^${escaped}$`, ignoreCase || process.platform === "win32" ? "si" : "s").test(normalized);
}

/**
 * Whether a permission's subjects match without case: file paths on macOS, as its volumes ignore case.
 * @param {string} permission
 * @param {string} [platform]
 * @returns {boolean}
 */
export function ignoresCase(permission, platform = process.platform) {
  return platform === "darwin" && PATH_PERMISSIONS.includes(permission);
}

/**
 * The permission a tool's calls are decided under.
 * @param {string} tool
 * @returns {string}
 */
export function permissionOf(tool) {
  return ALIASES[tool] ?? tool;
}

/**
 * What a call names, which its rules' patterns match: its paths (relative to the folder when inside it), else its
 * addresses, else its commands' whole text, else `*`.
 * @param {Record<string, unknown>} args
 * @param {{ paths?: unknown[], urls?: string[], commands?: string[] } | undefined} declaration
 * @param {string} folder
 * @param {(text: string) => string[]} [split]  the commands a shell command line runs (the shell-command-policy
 *   feature's); without it, a line is matched whole
 * @returns {{ kind: "path" | "url" | "command" | "none", values: string[] }}
 */
export function subjectsOf(args, declaration, folder, split = (text) => [text]) {
  const paths = pathsOfCall(declaration, args);
  if (paths.length) {
    return {
      kind: "path",
      values: paths.map((path) => {
        const full = isAbsolute(path) ? resolve(path) : resolve(folder, path);
        const rel = relative(folder, full);
        if (rel === "") return ".";
        return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel.replaceAll("\\", "/") : full;
      }),
    };
  }
  const urls = urlsOfCall(declaration, args);
  if (urls.length) return { kind: "url", values: urls };
  const commands = commandsOfCall(declaration, args).map((command) => command.trim()).filter(Boolean);
  if (commands.length) return { kind: "command", values: [...new Set(commands.flatMap((command) => split(command)).map((part) => part.trim()).filter(Boolean))] };
  return { kind: "none", values: ["*"] };
}

/**
 * The last rule of the tables whose permission and pattern match, or the default `ask` (Kilo Code's `evaluate`).
 * @param {string} permission
 * @param {string} subject
 * @param {{ permission: string, pattern: string, action: string }[]} rules  flattened, in order
 * @param {string} [platform]
 * @returns {{ permission: string, pattern: string, action: string, source?: string }}
 */
export function evaluate(permission, subject, rules, platform = process.platform) {
  const fold = ignoresCase(permission, platform);
  return rules.findLast((rule) => wildcardMatch(permission, rule.permission) && wildcardMatch(subject, rule.pattern, fold)) ?? { permission, pattern: "*", action: "ask", source: "default" };
}

/**
 * Whether a glob names a path: a glob without `/` matches the path's last part; a glob with one matches the path
 * or any tail of it that starts at a folder. A glob starting with `!` excludes what an earlier glob named.
 * @param {string} path
 * @param {string[]} globs
 * @param {boolean} [ignoreCase]
 * @returns {boolean}
 */
export function pathMatches(path, globs, ignoreCase = false) {
  const parts = String(path).replaceAll("\\", "/").split("/").filter(Boolean);
  const tails = parts.map((_, at) => parts.slice(at).join("/"));
  let named = false;
  for (const entry of globs) {
    const negated = entry.startsWith("!");
    const glob = (negated ? entry.slice(1) : entry).replace(/^\/+/, "");
    if (!glob) continue;
    const hit = glob.includes("/") ? tails.some((tail) => wildcardMatch(tail, glob, ignoreCase)) : wildcardMatch(parts.at(-1) ?? "", glob, ignoreCase);
    if (hit) named = !negated;
  }
  return named;
}

/**
 * The rules an ignore file's lines become, as Kilo Code migrates `.kilocodeignore`: each glob denies paths under
 * it, and a `!` line allows what it names again. Blank lines and `#` comments are skipped. A glob without `/` names
 * a file or folder at any depth; a glob with one is anchored at the folder.
 * @param {string} text
 * @returns {{ permission: string, pattern: string, action: string, source: string }[]}
 */
export function ignoreRules(text) {
  const rules = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    const glob = (negated ? line.slice(1) : line).replace(/\/+$/, "");
    if (!glob) continue;
    const anchored = glob.includes("/");
    const base = glob.replace(/^\/+/, "");
    const patterns = anchored ? [base, `${base}/*`] : [base, `${base}/*`, `*/${base}`, `*/${base}/*`];
    for (const pattern of patterns) rules.push({ permission: "*", pattern, action: negated ? "allow" : "deny", source: "ignore" });
  }
  return rules;
}

/**
 * Said when the node opens about a person's rule that names a tool declared as another (a tool alias) by its own
 * name: a call of that tool is decided as the call of the other it makes, so the rule would decide none of its calls.
 * @param {{ permission: string, pattern: string, action: string }} rule
 * @param {string} agent  the agent's name
 * @param {string} alias  the tool declared as another
 * @param {string} target  the tool it is declared as
 * @param {string} permission  the target's permission
 * @returns {string}
 */
export function aliasRuleText(rule, agent, alias, target, permission) {
  return `The permission rule ${rule.permission} ${rule.pattern} ${rule.action} of ${agent} names ${alias}, another name for ${target}, and decides none of its calls: a call of ${alias} is decided as the call of ${target} it makes. Write the rule for the permission ${permission} instead, with a pattern of what that call names.`;
}

/**
 * The problems of an agent's rules with the tools its declarations give as others (tool aliases): one sentence for
 * each rule whose permission matches such a tool's own name and not the permission of the tool it is declared as.
 * @param {{ permission: string, pattern: string, action: string }[]} rules
 * @param {Record<string, object>} declarations  the agent's tools' declarations, by name
 * @param {string} agent  the agent's name
 * @returns {string[]}
 */
export function aliasRuleProblems(rules, declarations, agent) {
  const aliases = Object.keys(declarations).filter((name) => declarations[name]?.as).map((name) => ({ name, target: callAsDeclared(declarations, name, {}).name }));
  return rules.flatMap((rule) =>
    aliases
      .filter(({ name, target }) => wildcardMatch(name, rule.permission) && !wildcardMatch(permissionOf(target), rule.permission))
      .map(({ name, target }) => aliasRuleText(rule, agent, name, target, permissionOf(target))),
  );
}

/**
 * The tools a set of rules hides from the model: those whose permission's last matching rule denies everything
 * (`deny` with pattern `*`), as Kilo Code removes them from the tool list. A tool declared as another (an alias) has
 * that tool's permission, so it is hidden with it.
 * @param {string[]} tools
 * @param {{ permission: string, pattern: string, action: string }[]} rules
 * @param {Record<string, object>} [declarations]  the agent's tools' declarations, by name
 * @returns {string[]}
 */
export function hiddenTools(tools, rules, declarations = {}) {
  return tools.filter((tool) => {
    const permission = permissionOf(callAsDeclared(declarations, tool, {}).name);
    const last = rules.findLast((rule) => wildcardMatch(permission, rule.permission));
    return last?.action === "deny" && last.pattern === "*";
  });
}

/**
 * @typedef {object} Decision
 * @property {"allow" | "ask" | "deny" | "classify" | "classify-if-unisolated"} action
 * @property {string} permission
 * @property {string[]} patterns  what the call names
 * @property {string[]} always  the patterns an "always" answer saves; empty when it saves nothing
 * @property {{ permission: string, pattern: string, action: string, source?: string }[]} rules  the rules that decided
 * @property {boolean} sensitive  a sensitive path made it ask
 */

/**
 * What to do with a tool call.
 * @param {object} input
 * @param {string} input.tool
 * @param {Record<string, unknown>} input.args
 * @param {object | undefined} input.declaration
 * @param {string} input.folder
 * @param {{ permission: string, pattern: string, action: string }[]} input.rules  the base table then the agent's rules, in order
 * @param {{ permission: string, pattern: string, action: string }[]} [input.ignore]  the ignore files' rules, for paths only
 * @param {(permission: string, subject: string) => boolean} [input.saved]  whether a saved approval covers a subject
 * @param {string[]} [input.sensitivePaths]
 * @param {string[]} [input.protectedPaths]
 * @param {string} [input.platform]
 * @param {(text: string) => string[]} [input.split]  the commands a shell command line runs, matched one by one
 * @returns {Decision}
 */
export function decide({ tool, args, declaration, folder, rules, ignore = [], saved = () => false, sensitivePaths = [], protectedPaths = [], platform = process.platform, split }) {
  const permission = permissionOf(tool);
  const subjects = subjectsOf(args ?? {}, declaration, folder, split);
  const fold = ignoresCase(permission, platform) || subjects.kind === "path" && platform === "darwin";
  const table = subjects.kind === "path" ? [...rules, ...ignore] : rules;
  let action = "allow";
  const deciding = [];
  let sensitive = false;
  for (const subject of subjects.values) {
    const rule = evaluate(permission, subject, table, platform);
    let own = rule.action;
    if (own !== "deny" && saved(permission, subject)) own = "allow";
    if (own !== "deny" && subjects.kind === "path" && pathMatches(subject, sensitivePaths, fold)) {
      own = "ask";
      sensitive = true;
    }
    if (STRICTNESS[own] > STRICTNESS[action]) {
      action = own;
      deciding.length = 0;
    }
    if (own === action) deciding.push(rule);
  }
  const guarded = sensitive || (subjects.kind === "path" && subjects.values.some((subject) => pathMatches(subject, protectedPaths, fold)));
  const denying = deciding.filter((rule) => rule.action === "deny").map(({ permission: p, pattern, action: a }) => ({ permission: p, pattern, action: a }));
  return { action, permission, patterns: subjects.values, always: guarded ? [] : subjects.values, rules: action === "deny" ? denying : deciding, sensitive };
}
