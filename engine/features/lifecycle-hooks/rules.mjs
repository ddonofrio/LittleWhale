// The lifecycle-hooks feature's rules, as plain functions: the hook config a set of `hooks` rows makes, in the
// format DeepSeek Harness's hook bridges read (Claude Code's `hooks.json`, which Codex's shares), the events each
// format runs, how hook files the user lists are found and merged with the rows, and the notes for rows a format
// cannot run. They read and run nothing; plugin.mjs reads the files and mounts the bridge.
import { isAbsolute, resolve } from "node:path";

/** The events a hook row may name, in the order Claude Code lists them; `hooks-claude-code` runs all of them. */
export const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "SubagentStart", "SubagentStop"];

/** The events `hooks-codex` runs (vendor/deepseek/packages/experimental/hooks-codex/src/config.ts, CODEX_EVENTS). */
export const CODEX_EVENTS = ["PreToolUse", "PostToolUse", "SessionStart", "UserPromptSubmit", "Stop"];

/** The hook formats, each the DeepSeek Harness bridge that runs it. */
export const FORMATS = ["claude-code", "codex"];

/** Events whose matcher the bridges ignore: they have no subject to match. */
const UNMATCHED = new Set(["UserPromptSubmit", "Stop"]);

/**
 * The events a format runs.
 * @param {string} format
 * @returns {string[]}
 */
export function eventsOf(format) {
  return format === "codex" ? CODEX_EVENTS : EVENTS;
}

/**
 * A hook config, `{ hooks: { <event>: [{ matcher?, hooks: [{ type: "command", command, timeout }] }] } }`, from the
 * rows of the `hooks` option. Each row is its own matcher group, so rows run in the order given. A row whose event
 * the format does not run, or whose command is empty, is left out. An empty matcher, or one on an event with no
 * subject, matches everything and is not written.
 * @param {{ event: string, matcher: string, command: string, timeoutSeconds: number }[]} rows
 * @param {string} [format]
 * @returns {{ hooks: Record<string, object[]> }}
 */
export function configOfRows(rows = [], format = "claude-code") {
  const events = eventsOf(format);
  const hooks = {};
  for (const row of rows) {
    if (!events.includes(row.event) || !row.command?.trim()) continue;
    const matcher = UNMATCHED.has(row.event) ? "" : (row.matcher ?? "").trim();
    (hooks[row.event] ??= []).push({ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: row.command, timeout: row.timeoutSeconds }] });
  }
  return { hooks };
}

/**
 * The event map of a hook file's parsed JSON: a settings file's `hooks` value, or the bare map, as the bridges read
 * it; null when it is neither.
 * @param {unknown} raw
 * @returns {Record<string, unknown[]> | null}
 */
export function eventMapOf(raw) {
  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!isObject(raw)) return null;
  return isObject(raw.hooks) ? raw.hooks : raw;
}

/**
 * One hook config made of several: each event's matcher groups, in the order the configs are given.
 * @param {unknown[]} configs  parsed hook files or configs from rows
 * @returns {{ hooks: Record<string, unknown[]> }}
 */
export function mergeConfigs(configs) {
  const hooks = {};
  for (const config of configs) {
    const map = eventMapOf(config);
    if (!map) continue;
    for (const [event, groups] of Object.entries(map)) {
      if (Array.isArray(groups)) (hooks[event] ??= []).push(...groups);
    }
  }
  return { hooks };
}

/**
 * Where a hook file the user listed is: an absolute path as written, a relative one inside the environment.
 * @param {string} path
 * @param {string} environment
 * @returns {string}
 */
export function hookFilePath(path, environment) {
  return isAbsolute(path) ? resolve(path) : resolve(environment, path);
}

/**
 * The sentence for the user when a listed hook file cannot be used.
 * @param {string} path
 * @param {string} reason
 * @returns {string}
 */
export function unreadableFileText(path, reason) {
  return `The hook file ${path} was not loaded: ${reason}. Its hooks do not run.`;
}

/**
 * Notes for the user about rows a format cannot run.
 * @param {{ event: string }[]} rows
 * @param {string} format
 * @param {string} agentName
 * @returns {string[]}
 */
export function unsupportedNotes(rows = [], format, agentName) {
  const events = eventsOf(format);
  const skipped = [...new Set(rows.filter((row) => !events.includes(row.event)).map((row) => row.event))];
  return skipped.map((event) => `The ${event} hooks of ${agentName} do not run: the ${format} hook format has no ${event} event.`);
}
