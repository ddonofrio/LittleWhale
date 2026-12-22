// The long-commands feature: a shell command that takes long gives the turn back to its agent, with what it printed
// so far, and keeps running; the agent waits for it again, reads it, or stops it. Commands and jobs are DeepSeek
// Harness's: a command is a job its call waits for, and this feature sets how long, gives every agent with a shell
// the tools that follow a job, and says in each result where the command stands. The rules and texts are rules.mjs;
// plugin.mjs applies them; transforms.mjs words the arguments that set a wait. It is off in every preset.
import { toolDeclarations } from "../../definition/arguments.mjs";
import { hasJobTools, jobsRow } from "../../tools/jobs/family.mjs";
import { SHELLS } from "../../tools/shell/family.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { longCommandsOn, SHORTEST_WAIT_SECONDS, STOP_TOOL, WAIT_TOOL } from "./rules.mjs";
import { longCommandsTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The tools an agent with a shell needs: one waits for a command and reads it, the other stops it. */
export const FOLLOWING_TOOLS = [WAIT_TOOL, STOP_TOOL];

/** Commands an agent may leave running when the harness mounts no background-jobs feature to say: its own start value. */
const LEFT_RUNNING = 4;

const SECOND = 1000;
const WHEN = { option: "longCommands", is: [true] };
const same = (value) => ({ littlewhale: value, deepseek: value, kilo: value, unsloth: value });

/** The shell an agent has on a platform, or undefined. */
const shellOf = (agent, platform) => Object.keys(SHELLS).find((id) => agent.tools.includes(id) && (SHELLS[id].platform === "win32") === (platform === "win32"));

/** The job tools an agent is given because its definition does not list them. */
const missing = (agent) => FOLLOWING_TOOLS.filter((id) => !agent.tools.includes(id));

export default {
  id: "long-commands",
  title: "Long commands",
  summary: "A shell command that takes long gives the turn back to its agent with what it printed so far, and keeps running until it ends or the agent stops it.",
  options: [
    {
      id: "longCommands",
      kind: "toggle",
      label: "Look in on long commands",
      help: "A command that is still running after a while gives the turn back to the agent, which is told how long it has run and what it printed, and waits again, reads it, or stops it. No time limit ends the command. Every agent with a shell is given the two tools this takes. A command still running when its agent answers is stopped, and the agent is told. Off, a command is stopped at its time limit.",
      presets: same(false),
      from: { deepseek: "tool-bash promoteOnTimeout, with the job tools", kilo: "none: a command is stopped at its time-out", unsloth: "none" },
    },
    {
      id: "commandWaitSeconds",
      kind: "number",
      min: SHORTEST_WAIT_SECONDS,
      max: 3600,
      label: "Tell the agent after (seconds)",
      help: "How long a command runs, or is waited for again, before the agent is told how it goes, when the call does not say.",
      when: WHEN,
      presets: same(120),
    },
    {
      id: "longestCommandWaitSeconds",
      kind: "number",
      min: SHORTEST_WAIT_SECONDS,
      max: 86_400,
      label: "Longest wait a call may ask for (seconds)",
      help: "An agent that knows a command takes long asks in the call to be told later. A longer time than this is taken as this one, and the agent is told so.",
      when: WHEN,
      presets: same(3600),
    },
  ],
  behaviors: [
    { id: "gives-back", text: "A command still running after its wait returns what it printed so far, how long it has run, and the calls that wait for it, read it, and stop it; it keeps running.", on: "scripted" },
    { id: "quick-unchanged", text: "A command that ends within its wait returns exactly what it returns without this feature.", on: "scripted" },
    { id: "nothing-lost", text: "What a command prints between two looks is in the next one, once; the last one has its exit code.", on: "scripted" },
    { id: "hung-command", text: "A command that prints nothing and never ends costs one wait for each look, each says the whole time and that there is no output yet, and a stop ends it and says so.", on: "scripted" },
    { id: "asked-wait", text: "The call's own time sets its wait: under the shortest it is taken as the shortest, over the longest as the longest, and the agent is told that.", on: "scripted" },
    { id: "looks-apart", text: "A look without waiting that follows another at once waits until the shortest time has passed.", on: "scripted" },
    { id: "no-time-limit", text: "The tool call time limit stops neither a command nor a wait for one.", on: "scripted" },
    { id: "stopped-at-answer", text: "A command still running when its agent answers is stopped, and the agent is told and answers again.", on: "scripted" },
    { id: "subagent-background", text: "A subagent that answers with a command of its own in the background is told the same; the lead's keep running, as it chose.", on: "scripted" },
    { id: "server-lives", text: "A server started with & outlives its command and its agent, as without this feature.", on: "scripted" },
    { id: "tools-from-the-start", text: "An agent with a shell and no job tools has job_output and job_kill from its first request, no run_in_background, and the arguments that set a wait say what they mean.", on: "scripted" },
    { id: "left-running-limit", text: "With as many commands left running as the harness allows, one more is refused with their list.", on: "scripted" },
    { id: "each-look-a-step", text: "Each look is a step of the agent: its planner may review it, and the chronometer may tell the time.", on: "scripted" },
  ],
  /**
   * What the job tools it gives an agent declare, as their family does.
   * @param {{ agent: { tools: string[] }, definition: object, families: object[] }} input
   */
  declareTools({ agent, definition, families }) {
    if (!longCommandsOn(definition.options) || !Object.keys(SHELLS).some((id) => agent.tools.includes(id))) return {};
    const library = toolDeclarations(families);
    return Object.fromEntries(missing(agent).filter((id) => library[id]).map((id) => [id, library[id]]));
  },
  /**
   * The root plugin, the shell executor's ceiling raised to the longest wait, the job tools of each agent with a shell
   * that lacks them, and the texts of the arguments that set a wait.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, platform: string, paths: { environment: string } }} input
   */
  compile({ definition, options, platform, paths }) {
    if (!options.longCommands) return {};
    const limits = { waitMs: options.commandWaitSeconds * SECOND, longestMs: options.longestCommandWaitSeconds * SECOND };
    const agents = definition.agents.filter((agent) => shellOf(agent, platform));
    if (!agents.length) return {};
    const atOnce = definition.options["background-jobs"]?.maxJobsPerAgent;
    const given = (agent) => agents.includes(agent) && missing(agent).length > 0;
    return {
      root: [{
        id: "littlewhale-long-commands",
        name: PLUGIN,
        config: { ...limits, atOnce: atOnce === undefined ? LEFT_RUNNING : atOnce, agents: Object.fromEntries(agents.map((agent) => [presetIdOf(agent.id), { background: hasJobTools(agent) }])) },
      }],
      patch: ["bash-sandbox", "pwsh-sandbox"].map((id) => ({ id, config: { cwd: paths.environment, maxTimeoutMs: limits.longestMs } })),
      preset: (agent) => (given(agent) ? [jobsRow(definition.options)] : []),
      tools: (agent) => (given(agent) ? Object.fromEntries(missing(agent).map((id) => [id, { from: id }])) : {}),
      gateway: [longCommandsTransform(limits)],
    };
  },
};
