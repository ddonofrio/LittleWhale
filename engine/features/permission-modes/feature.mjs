// The permission-modes feature: the starting point of every tool call's permission decision, per agent. A mode is
// a base table of permission rules (rule.mjs) that the permission-rules feature reads before the agent's own rules;
// a client may change a live session's mode, and the change is kept in its log. plugin.mjs keeps each session's
// mode and provides the tables.
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { MODES } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The command a client changes a session's mode with. */
export const COMMAND = "permission-mode";

export default {
  id: "permission-modes",
  title: "Permission mode",
  summary: "What an agent may do without asking: refuse changes, ask about everything, ask about what is risky, follow the rules, or ask about nothing.",
  options: [
    {
      id: "permissionMode",
      kind: "select",
      perAgent: true,
      label: "Mode",
      help: "The starting point of every tool call's decision; the permission rules can override it. Calls outside the environment folder follow the environment feature in every mode.",
      choices: [
        { id: "read-only", label: "Read only", help: "Tools that may change something are refused; reading runs." },
        { id: "ask", label: "Ask", help: "Every call asks, except the agent's own notes and plans." },
        { id: "auto", label: "Automatic", help: "Reading runs; the risk classifier lets ordinary work run and asks about risky calls." },
        { id: "rules", label: "Rules", help: "The permission rules decide; a call no rule matches asks." },
        { id: "off", label: "Off", help: "Nothing asks, except a risky shell command that runs without OS isolation." },
        { id: "full", label: "Full access", help: "Nothing asks. Risky: every call the rules do not deny runs." },
      ],
      presets: { littlewhale: "auto", deepseek: "rules", kilo: "rules", unsloth: "auto" },
      from: { deepseek: "permission presets (workspace-write: rules allowing everything)", kilo: "permission rules", unsloth: "permission_mode ask | auto | off | full" },
    },
    {
      id: "sessionModeOverride",
      kind: "toggle",
      advanced: true,
      label: "The client may change the mode",
      help: `A client may change a live session's mode with the "${COMMAND}" command; the change is kept in the session's log and holds when it is resumed.`,
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: true },
      from: { deepseek: "session/resume permissionMode", kilo: "/auto-approve for the session", unsloth: "permission_mode per request" },
    },
  ],
  behaviors: [
    { id: "read-only-refuses", text: "Under read-only, a write is refused and a read inside the folder runs.", on: "scripted" },
    { id: "ask-asks", text: "Under ask, a read asks once, and a tool that never needs approval (todo_write) does not ask.", on: "scripted" },
    { id: "auto-classifies", text: "Under auto, ls runs without asking and rm -rf build asks.", on: "scripted" },
    { id: "off-unisolated", text: "Under off, a risky shell command asks when nothing says the shell runs under OS isolation, and an ordinary one runs.", on: "scripted" },
    { id: "full-never-asks", text: "Under full, no call asks.", on: "scripted" },
    { id: "client-changes-mode", text: "A client's mode change is kept in the session's log and applies from the next tool call.", on: "scripted" },
    { id: "resume-keeps-mode", text: "A resumed session keeps the mode the client last set.", on: "scripted" },
  ],
  /**
   * The root row of the plugin: each agent's mode and tools, by preset: those it lists and those features give it, such
   * as a planner's task tools. A tool declared as another (an alias) is decided as the call of that one it makes.
   * @param {{ definition: { agents: { id: string, tools: string[] }[] }, options: { sessionModeOverride: boolean }, optionsFor: (agent: object) => { permissionMode: string }, declarations: (agent: object) => Record<string, object> }} input
   */
  compile({ definition, options, optionsFor, declarations }) {
    const agents = Object.fromEntries(
      definition.agents.map((agent) => [
        presetIdOf(agent.id),
        { agentId: agent.id, mode: MODES.includes(optionsFor(agent).permissionMode) ? optionsFor(agent).permissionMode : "ask", tools: Object.fromEntries(Object.entries(declarations(agent)).filter(([, declaration]) => !declaration.as)) },
      ]),
    );
    return { root: [{ id: "littlewhale-permission-modes", name: PLUGIN, config: { agents, override: options.sessionModeOverride } }] };
  },
};
