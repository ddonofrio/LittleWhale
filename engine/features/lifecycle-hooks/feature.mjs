// The lifecycle-hooks feature: commands a user attaches to moments of a run (a session's start, a prompt, before
// and after a tool call, the end of a turn, a subagent's start and end), which may block what happens, add context
// the model reads, or keep a turn going. DeepSeek Harness's hook bridges (`hooks-claude-code`, `hooks-codex`) run
// them; this feature declares the options, builds each agent's hook config (rules.mjs), and mounts plugin.mjs in the
// agent's preset, which writes the config to the node's private folder and loads the bridge. Hooks come only from
// the options: a hook file in the project is read only when `hookFiles` lists it.
import { presetId } from "../../compile/baseline.mjs";
import { configOfRows, EVENTS, FORMATS, unsupportedNotes } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The name of the hook config of a bridge mounted at the root, for every agent. */
export const ROOT = "all-agents";

/** The longest time a hook row may give, in seconds: an hour, past which a hook is a job, not a check. */
export const MAX_TIMEOUT_SECONDS = 3600;

const EVENT_HELP = {
  SessionStart: "when a session starts; may add context",
  UserPromptSubmit: "when the agent receives a prompt; may block it or add context",
  PreToolUse: "before a tool call; may refuse it or ask the user",
  PostToolUse: "after a tool call; may add context or block its result with feedback",
  Stop: "when a turn is about to end; may keep it going one more step",
  SubagentStart: "when a subagent starts; may add context to it",
  SubagentStop: "when a subagent ends; observes only",
};

export default {
  id: "lifecycle-hooks",
  title: "Lifecycle hooks",
  summary: "Commands that run at moments of a run and may block a prompt or a tool call, add context, or keep a turn going.",
  options: [
    {
      id: "hooks",
      kind: "rules",
      perAgent: true,
      maxItems: 64,
      label: "Hooks",
      help: "Commands run at a moment of the agent's run, in the order listed, in the session's working folder, through the same shell and sandbox as the agent's commands. A command reads the event as JSON on stdin; exit code 2, or a JSON decision on stdout, blocks; JSON additionalContext adds text the model reads.",
      fields: [
        { id: "event", kind: "select", label: "Event", help: "When the command runs.", choices: EVENTS.map((id) => ({ id, label: id, help: EVENT_HELP[id] })) },
        { id: "matcher", kind: "text", maxLength: 256, label: "Matcher", help: "For tool events, the tools it runs for: a name, names joined by |, or a regular expression; empty for every tool. SessionStart matches the start's source." },
        { id: "command", kind: "text", maxLength: 4096, label: "Command", help: "The shell command to run." },
        { id: "timeoutSeconds", kind: "number", min: 1, max: MAX_TIMEOUT_SECONDS, label: "Time limit (seconds)", help: "A command still running after this long is stopped, and the run goes on as if it had not blocked." },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "hooks-claude-code / hooks-codex configPath (experimental, not mounted)", kilo: "plugin hooks are in-process JavaScript, not commands", unsloth: "none" },
    },
    {
      id: "hookFormat",
      kind: "select",
      label: "Hook format",
      help: "Whose hook protocol the commands speak: the payloads they read and the answers they give.",
      choices: [
        { id: "claude-code", label: "Claude Code", help: "Seven events; PreToolUse may deny or ask." },
        { id: "codex", label: "Codex", help: "Five events, no subagent events; payloads name the model; PreToolUse may only deny." },
      ],
      presets: { littlewhale: "claude-code", deepseek: "claude-code", kilo: "claude-code", unsloth: "claude-code" },
      from: { deepseek: "hooks-claude-code or hooks-codex", kilo: "none", unsloth: "none" },
    },
    {
      id: "hookFiles",
      kind: "list",
      maxItems: 16,
      maxLength: 1024,
      advanced: true,
      label: "Hook files",
      help: "Hook config files to run besides the rows: a hooks.json or a settings file with a hooks key, in the hook format. A relative path is inside the environment. A file in the project runs only when listed here, since it can run any command.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "hooks-claude-code configPath", kilo: "none (plugins from .kilo/plugin are JavaScript)", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "pre-tool-deny", text: "A PreToolUse hook that blocks a bash call keeps it from running; the model reads `Error: blocked by PreToolUse hook`, or the hook's reason.", on: "scripted" },
    { id: "pre-tool-ask", text: "A PreToolUse hook that answers ask turns the call into an approval for the user.", on: "scripted" },
    { id: "post-tool-context", text: "A PostToolUse hook's additional context reaches the model with the tool's result.", on: "scripted" },
    { id: "stop-continues", text: "A Stop hook that blocks gives the turn one more step, steered with `continue: blocked by Stop hook`.", on: "scripted" },
    { id: "prompt-blocked", text: "A UserPromptSubmit hook that blocks ends the turn as blocked, with no model request.", on: "scripted" },
    { id: "session-start-context", text: "A SessionStart hook's additional context reaches the model in that session.", on: "scripted" },
    { id: "logged-pairs", text: "Each hook run writes hook/invoked then hook/result, adjacent, to the session log.", on: "scripted" },
    { id: "timeout-proceeds", text: "A hook past its time limit is stopped and the call it guarded runs.", on: "scripted" },
    { id: "project-not-loaded", text: "A hooks file in the project does not run unless hookFiles lists it.", on: "scripted" },
  ],
  /**
   * Each agent's preset row, when it has hooks or the harness lists hook files; notes for rows the format cannot run.
   * @param {{ definition: { agents: object[] }, options: { hookFormat: string, hookFiles: string[] }, optionsFor: (agent: object) => { hooks: object[] }, paths: { environment: string } }} input
   */
  compile({ definition, options, optionsFor, paths }) {
    const format = FORMATS.includes(options.hookFormat) ? options.hookFormat : "claude-code";
    const files = options.hookFiles ?? [];
    const notes = definition.agents.flatMap((agent) => unsupportedNotes(optionsFor(agent).hooks, format, agent.name ?? agent.id));
    const rowsOf = (agent) => optionsFor(agent).hooks ?? [];
    const row = (preset, rows, model) => ({ id: "littlewhale-lifecycle-hooks", name: PLUGIN, config: { preset, format, config: configOfRows(rows, format), files, environment: paths?.environment, model } });
    const first = definition.agents[0];
    // Every agent with the same hooks: one bridge at the root, which also sees each session start. Otherwise one in
    // each agent's preset, which an agent joins after its session started (SessionStart; see the README's limits).
    if (definition.agents.every((agent) => JSON.stringify(rowsOf(agent)) === JSON.stringify(rowsOf(first)))) {
      if (!rowsOf(first).length && !files.length) return { notes };
      return { notes, root: [row(ROOT, rowsOf(first), first.models?.[0]?.modelId ?? "")] };
    }
    return {
      notes,
      preset(agent) {
        const rows = rowsOf(agent);
        return rows.length || files.length ? [row(presetId(agent.id), rows, agent.models?.[0]?.modelId ?? "")] : [];
      },
    };
  },
};
