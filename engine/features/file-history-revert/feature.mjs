// The file-history-revert feature: the engine records what the agents' tools change in the environment, turn by
// turn, in a store of its own outside the environment; a client lists a turn's changed files with their line
// counts, reads their diffs, and reverts the files to before a turn, which also branches the conversation into a new
// session that continues before that turn. The rules are rules.mjs and diff.mjs, the store store.mjs, and
// plugin.mjs follows the agents and answers the client's commands.
import { dirname, join } from "node:path";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { declaredTools } from "../environment/feature.mjs";
import { storeFolder } from "./store.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The kinds of history, as the `fileHistory` option names them. */
export const MODES = ["off", "turn-summary", "step-snapshots", "call-history"];

/**
 * The engine's folder of file histories: `file-history` in its home, beside the node folders (`<home>/nodes/<id>`).
 * @param {{ node: string }} paths
 * @returns {string}
 */
export function historyRoot(paths) {
  return join(dirname(dirname(paths.node)), "file-history");
}

const WHEN_ON = { option: "fileHistory", is: ["turn-summary", "step-snapshots", "call-history"] };

export default {
  id: "file-history-revert",
  title: "File history and revert",
  summary: "What each turn changed in the environment's files, as diffs, and a revert to before any turn that continues the conversation from there.",
  options: [
    {
      id: "fileHistory",
      kind: "select",
      label: "File history",
      help: "What the engine records of the agents' changes to files, in its own store outside the folder.",
      choices: [
        { id: "off", label: "Off", help: "Nothing is recorded; nothing can be listed or reverted." },
        { id: "turn-summary", label: "Per turn", help: "One record per turn of the lead: a snapshot of the folder at the turn's start and end when the folder is a git checkout, otherwise only the changes of the file tools. Subagents' file-tool changes are not recorded." },
        { id: "step-snapshots", label: "Per step", help: "A snapshot of the folder at the start and end of each step of every agent." },
        { id: "call-history", label: "Per tool call", help: "A snapshot around each tool call that may change files, so every change is attributed to the call and agent that made it, with or without git." },
      ],
      presets: { littlewhale: "call-history", deepseek: "turn-summary", kilo: "step-snapshots", unsloth: "call-history" },
      from: {
        deepseek: "workspace-changes: per-turn git snapshots and file-tool captures",
        kilo: "snapshot: a shadow git repository written at each step's start and finish",
        unsloth: "file_history: begin_call and end_call around each tool call",
      },
    },
    {
      id: "historyMaxFileBytes",
      kind: "number",
      min: 1024,
      max: 64 * 1024 * 1024,
      advanced: true,
      label: "Largest file kept",
      help: "A file larger than this many bytes is listed as untracked, without its content: its diff cannot be shown and a revert cannot put it back.",
      when: WHEN_ON,
      presets: { littlewhale: 16 * 1024 * 1024, deepseek: 2 * 1024 * 1024, kilo: 2 * 1024 * 1024, unsloth: 16 * 1024 * 1024 },
      from: { deepseek: "workspace-changes maxFileBytes (2 MiB)", kilo: "snapshot: untracked files over 2 MiB are left out", unsloth: "file_history MAX_FILE_BYTES (16 MiB)" },
    },
    {
      id: "revert",
      kind: "toggle",
      label: "Revert",
      help: "Whether the client may revert files to before a turn. A revert also branches the conversation: the next message continues in a new session that holds the turns before it.",
      when: WHEN_ON,
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: true },
      from: { deepseek: "none: changes are shown, not undone", kilo: "session revert and unrevert", unsloth: "rewind, which the client follows with a branched conversation" },
    },
  ],
  behaviors: [
    { id: "turn-record", text: "A turn that edits a.txt and creates b.txt lists both under that turn, with the lines each added and removed, and their diffs.", on: "scripted" },
    { id: "over-size-untracked", text: "A file larger than historyMaxFileBytes is listed as untracked, without its content or a diff.", on: "scripted" },
    { id: "revert-before-turn", text: "Reverting to before turn 2 puts the files back as turn 1 left them, and deletes a file turn 2 created.", on: "scripted" },
    { id: "user-edit-conflict", text: "A file changed by someone else after the agents' last change of it is a conflict, left alone unless the revert is forced.", on: "scripted" },
    { id: "dry-run", text: "A dry-run revert changes nothing and says what a revert would do.", on: "scripted" },
    { id: "revert-undone", text: "A revert is recorded, and undoing it puts the files back as they were before it.", on: "scripted" },
    { id: "branch-session", text: "After a revert, the next message runs in a new session that holds the turns before the target; the old session is unchanged.", on: "scripted" },
    { id: "busy-refused", text: "A revert asked for while a tool call runs is refused as busy, and changes nothing.", on: "scripted" },
    { id: "turn-summary-no-git", text: "Per turn, in a folder that is not a git checkout, only the file tools' changes are listed, not a shell command's.", on: "scripted" },
    { id: "engine-files-skipped", text: "The files the engine saves under .littlewhale/, such as a cut tool result, are never listed.", on: "scripted" },
    { id: "subagent-attributed", text: "A subagent's changes are listed under its root session's turn and name the subagent's agent.", on: "scripted" },
    { id: "external-flagged", text: "A change made outside the agents' tool calls is listed as external, not as a turn's.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, unless history is off.
   * @param {{ definition: { agents: { id: string, tools: string[] }[] }, options: { fileHistory: string, historyMaxFileBytes: number, revert: boolean }, paths: { environment: string, node: string }, families?: object[] }} input
   */
  compile({ definition, options, paths, families = [] }) {
    if (options.fileHistory === "off") return {};
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), agent.id]));
    return {
      root: [
        {
          id: "littlewhale-file-history-revert",
          name: PLUGIN,
          config: {
            mode: options.fileHistory,
            maxFileBytes: options.historyMaxFileBytes,
            revert: options.revert,
            environment: paths.environment,
            folder: storeFolder(historyRoot(paths), paths.environment),
            tools: declaredTools(definition, families),
            agents,
          },
        },
      ],
    };
  },
};
