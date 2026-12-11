// The terminals family: persistent terminal sessions an agent opens, writes to, reads, signals, lists, and closes,
// on DeepSeek Harness's own plugins, mounted in the agent's preset inside a group that holds the family's own
// terminal service: `dsh-terminal` (the sessions), `dsh-terminal-bash` (the shell backend, under the node's sandbox),
// and the experimental `dsh-tool-terminal` (the six tools). Background sends need the job tools to be read and
// stopped, so they are offered only to an agent that has them (the jobs family).
import { hasJobTools } from "../jobs/family.mjs";

/** The tools `dsh-tool-terminal` registers, by library id. */
export const TERMINAL_TOOLS = ["terminal_open", "terminal_send", "terminal_read", "terminal_signal", "terminal_close", "terminal_list"];

/** The group's id in an agent's preset. */
export const GROUP_ID = "lw-terminals";

/**
 * The rows of an agent's preset for its terminal tools.
 * @param {{ agent: { tools: string[] }, platform: string }} input
 * @returns {object[]}
 */
export function terminalRows({ agent, platform }) {
  return [
    {
      id: GROUP_ID,
      name: "cordis:group",
      group: true,
      isolate: { terminals: true },
      config: [
        { id: "lw-terminal-service", name: "@deepseek-ai/dsh-terminal" },
        // The backend registers the `shell` type that `terminal_open` names; on Windows its shell is PowerShell.
        { id: "lw-terminal-shell", name: "@deepseek-ai/dsh-terminal-bash", config: { shellDialect: platform === "win32" ? "pwsh" : "bash" } },
        { id: "lw-tool-terminal", name: "@deepseek-ai/dsh-tool-terminal", config: { enableRunInBackground: hasJobTools(agent) } },
      ],
    },
  ];
}

/** Every terminal tool is tested on the scripted model and on a live one; the classes beyond `valid` are per tool. */
const LIVE = { id: "live", on: "live" };
const VALID = { id: "valid", on: "scripted" };

export default {
  id: "terminals",
  title: "Terminals",
  tools: [
    { id: "terminal_open", when: "the harness gives it persistent terminals (background-jobs terminals)", paths: ["cwd"], classes: [VALID, { id: "cwd", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "boundary", on: "scripted" }, LIVE] },
    { id: "terminal_send", when: "the harness gives it persistent terminals (background-jobs terminals)", commands: ["text"], classes: [VALID, { id: "background", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "boundary", on: "scripted" }, { id: "limits", on: "scripted" }, LIVE] },
    { id: "terminal_read", when: "the harness gives it persistent terminals (background-jobs terminals)", readOnly: true, classes: [VALID, { id: "failure", on: "scripted" }, LIVE] },
    { id: "terminal_signal", when: "the harness gives it persistent terminals (background-jobs terminals)", classes: [VALID, { id: "invalid-arguments", on: "scripted" }, LIVE] },
    { id: "terminal_close", when: "the harness gives it persistent terminals (background-jobs terminals)", classes: [VALID, { id: "failure", on: "scripted" }, LIVE] },
    { id: "terminal_list", when: "the harness gives it persistent terminals (background-jobs terminals)", readOnly: true, classes: [VALID, LIVE] },
  ],
  /**
   * The rows of one agent's preset for the terminal tools it has.
   * @param {{ agent: { tools: string[] }, tools: string[], platform: string }} input
   */
  compile({ agent, tools, platform }) {
    return { preset: terminalRows({ agent, platform }), surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
