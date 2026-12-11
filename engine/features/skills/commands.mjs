// Slash commands a user types: `/name arguments` at the start of a message. A name is a control command (it acts on
// the session and enters no model history: compact, plan, goal, permission), a template command (a Markdown file
// in a command folder, expanded into the message the model reads), a skill (its instructions join the turn), or
// nothing the engine knows, and the message stays a prompt. This module parses and expands; plugin.mjs decides,
// runs, and reads the files.
//
// The command-line syntax is DeepSeek Harness's (packages/interaction/commands, MIT). The argument tokenizer, the
// `$1`…`$N` and `$ARGUMENTS` rules, `` !`cmd` ``, and the template's front matter are Kilo Code's
// (packages/opencode/src/session/prompt.ts `command`, config/markdown.ts; commit 7c44bcc, MIT).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { splitSkillMarkdown } from "./discovery.mjs";

/** A command line: `/` at the start, a lowercase name, then the end or whitespace. DeepSeek Harness's syntax. */
export const COMMAND_LINE = /^\/([a-z0-9][a-z0-9_-]*)(?:\s([\s\S]*))?$/;

/** Kilo Code's argument tokenizer (`argsRegex`). */
export const ARGS = /(?:\[Image\s+\d+\]|"[^"]*"|'[^']*'|[^\s"']+)/gi;

/** Kilo Code's positional placeholder (`placeholderRegex`). */
export const PLACEHOLDER = /\$(\d+)/g;

/** Kilo Code's shell substitution (`bashRegex`). */
export const SHELL = /!`([^`]+)`/g;

/** The control commands and the node command each runs, as DeepSeek Harness's SDK offers them. */
export const CONTROL_COMMANDS = ["compact", "plan", "goal", "permission"];

/**
 * A message's command, or null when it is not one.
 * @param {string} text
 * @returns {{ name: string, input: string } | null}  `input`: everything after the name and its separator
 */
export function parseCommandLine(text) {
  const match = COMMAND_LINE.exec(String(text ?? ""));
  if (!match) return null;
  return { name: match[1], input: match[2] ?? "" };
}

/**
 * The arguments of a command, as Kilo Code splits them: quoted runs stay whole, their quotes trimmed.
 * @param {string} input
 * @returns {string[]}
 */
export function tokenize(input) {
  return (String(input).match(ARGS) ?? []).map((arg) => arg.replace(/^["']|["']$/g, ""));
}

/**
 * A template with its arguments put in. Kilo Code's rules: `$N` is the Nth argument and the highest `$N` takes the
 * rest; `$ARGUMENTS` is the whole input; with neither, the input is appended after a blank line.
 * @param {string} template
 * @param {string} input
 * @returns {string}
 */
export function expandTemplate(template, input) {
  const args = tokenize(input);
  const placeholders = template.match(PLACEHOLDER) ?? [];
  const last = placeholders.reduce((most, item) => Math.max(most, Number(item.slice(1))), 0);
  const withArgs = template.replace(PLACEHOLDER, (_, index) => {
    const position = Number(index);
    if (position - 1 >= args.length) return "";
    if (position === last) return args.slice(position - 1).join(" ");
    return args[position - 1];
  });
  let out = withArgs.replaceAll("$ARGUMENTS", input);
  if (!placeholders.length && !template.includes("$ARGUMENTS") && input.trim()) out = `${out}\n\n${input}`;
  return out;
}

/**
 * The shell commands a template runs, in order.
 * @param {string} template
 * @returns {string[]}
 */
export function shellCommandsOf(template) {
  return [...template.matchAll(SHELL)].map((match) => match[1]);
}

/**
 * A template with each `` !`cmd` `` replaced by the matching output, in order.
 * @param {string} template
 * @param {string[]} outputs
 * @returns {string}
 */
export function putShellOutputs(template, outputs) {
  let index = 0;
  return template.replace(SHELL, () => outputs[index++] ?? "");
}

/**
 * A template file: its front matter (`description`, `agent`, `model`, `subtask`) and its body. A file without
 * front matter is all body.
 * @param {string} text
 * @returns {{ description: string, agent: string | null, model: string | null, subtask: boolean | null, template: string }}
 */
export function parseTemplateFile(text) {
  const split = String(text).trimStart().startsWith("---") ? splitSkillMarkdown(text) : null;
  const front = split?.ok ? split.frontMatter : {};
  const body = split?.ok ? split.body : String(text);
  return {
    description: typeof front.description === "string" ? front.description : "",
    agent: typeof front.agent === "string" && front.agent ? front.agent : null,
    model: typeof front.model === "string" && front.model ? front.model : null,
    subtask: front.subtask === true || front.subtask === "true" ? true : front.subtask === false || front.subtask === "false" ? false : null,
    template: body.trim(),
  };
}

/**
 * The node command a control command runs and its parameters, or null when the name is no control command.
 * `/compact`; `/plan [text]`, `/plan off`; `/goal` (show), `/goal pause|resume|clear`, `/goal <objective>`;
 * `/permission <mode>`.
 * @param {string} name
 * @param {string} input
 * @param {string} session
 * @returns {{ command: string, params: Record<string, unknown> } | null}
 */
export function controlCommand(name, input, session) {
  const rest = String(input).trim();
  switch (name) {
    case "compact":
      return { command: "compact", params: { session } };
    case "plan":
      return rest === "off" ? { command: "plan-mode", params: { session, active: false } } : { command: "plan-mode", params: { session, active: true, ...(rest ? { text: rest } : {}) } };
    case "goal":
      if (!rest) return { command: "goal", params: { session, action: "show" } };
      if (["pause", "resume", "clear"].includes(rest)) return { command: "goal", params: { session, action: rest } };
      return { command: "goal", params: { session, action: "create", objective: rest } };
    case "permission":
      return { command: "permission-mode", params: { session, mode: rest } };
    default:
      return null;
  }
}

/**
 * What the user is told when a control command ran: its own text when it gives one.
 * @param {string} name
 * @param {unknown} result
 * @returns {string}
 */
export function controlResultText(name, result) {
  if (result && typeof result === "object" && typeof result.text === "string" && result.text) return result.text;
  if (name === "compact") return result?.compacted ? "The conversation was compacted." : "The conversation will be compacted when the agent is idle.";
  if (name === "permission") return `Permission mode: ${result?.mode ?? "unchanged"}.`;
  return `/${name} done.`;
}

/**
 * What the user is told when a control command failed.
 * @param {string} name
 * @param {string} message
 * @returns {string}
 */
export function controlFailedText(name, message) {
  return `/${name} failed: ${message}`;
}

/**
 * The message the parent reads after a template ran as a subtask.
 * @param {string} name
 * @param {string} agent  the subagent's name
 * @param {string} text  its answer
 * @returns {string}
 */
export function subtaskResultText(name, agent, text) {
  return `The command /${name} ran as a subtask of ${agent}, which answered:\n\n${text}`;
}

/**
 * The sentence when a template's subtask could not start, and the command ran in the turn instead.
 * @param {string} name
 * @param {string} reason
 * @returns {string}
 */
export function subtaskFailedText(name, reason) {
  return `The command /${name} could not run as a subtask (${reason}); it runs in this turn instead.`;
}

/** What each control command does, in a few words, for a client that lists the commands a user may type. */
export const CONTROL_HELP = {
  compact: { usage: "/compact", description: "Compact the conversation now." },
  plan: { usage: "/plan [text] | /plan off", description: "Turn plan mode on, with an optional first message, or off." },
  goal: { usage: "/goal [pause | resume | clear | objective]", description: "Show, pause, resume, clear, or set the goal." },
  permission: { usage: "/permission <mode>", description: "Change the permission mode: read-only, ask, auto, rules, off, or full." },
};

/**
 * The command files of some folders, the first of each name winning, as `/name` finds them: `{ name, description }`.
 * A folder that cannot be read is passed over.
 * @param {string[]} dirs
 * @returns {{ name: string, description: string }[]}
 */
export function commandFiles(dirs) {
  const found = new Map();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let names;
    try {
      names = readdirSync(dir).filter((file) => file.endsWith(".md")).sort();
    } catch {
      continue;
    }
    for (const file of names) {
      const name = file.slice(0, -3);
      if (found.has(name) || !COMMAND_LINE.test(`/${name}`)) continue;
      let description = "";
      try {
        description = parseTemplateFile(readFileSync(join(dir, file), "utf8")).description;
      } catch {
        // A file that cannot be read is listed without its description.
      }
      found.set(name, { name, description });
    }
  }
  return [...found.values()];
}

/**
 * The commands a user may type in a node, in the order a `/name` is read: the control commands the node answers,
 * then the command files, then the skills; a name taken by an earlier kind is not listed again, and a skill whose
 * name a command line cannot hold is left out.
 * @param {{ controls: string[], files: { name: string, description: string }[], skills: { name: string, description?: string }[] }} input
 * @returns {{ name: string, kind: "control" | "file" | "skill", usage: string, description: string }[]}
 */
export function commandList({ controls, files, skills }) {
  const listed = [];
  const taken = new Set();
  const add = (name, kind, usage, description) => {
    if (taken.has(name) || !COMMAND_LINE.test(`/${name}`)) return;
    taken.add(name);
    listed.push({ name, kind, usage, description: description ?? "" });
  };
  for (const name of CONTROL_COMMANDS) if (controls.includes(name)) add(name, "control", CONTROL_HELP[name].usage, CONTROL_HELP[name].description);
  for (const file of files) add(file.name, "file", `/${file.name} [arguments]`, file.description);
  for (const skill of skills) add(skill.name, "skill", `/${skill.name}`, skill.description);
  return listed;
}
