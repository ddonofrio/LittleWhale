// The agent-definition feature: what an agent is to the runtime (its preset, its code, its models), whether it may
// be a run's root, be launched, or both, and which agents start when a node starts. Its plugin (plugin.mjs) keeps
// the registry of the node's running instances that the subagents and agent-messaging features and the agents
// tool family read. The rules are rules.mjs.
import { AGENT_MODES, agentRecords, leadEntry, rootsToStart, START_AGENTS, swarmRecords } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * A note for the user when the lead's mode says it may only be launched: the lead still starts, since a node needs
 * one.
 * @param {string} agentName
 * @returns {string}
 */
export function leadModeNote(agentName) {
  return `${agentName} is the lead and starts with the node, although its mode says it may only be launched as a subagent.`;
}

export default {
  id: "agent-definition",
  title: "Agents",
  summary: "Whether each agent may start a run, be launched by another, or both, and which agents start when a run starts.",
  options: [
    {
      id: "agentMode",
      kind: "select",
      perAgent: true,
      label: "Agent role",
      help: "Whether the agent may be a root agent that starts with its swarm, may be launched by another agent as a subagent, or both.",
      choices: [
        { id: "primary", label: "Starts runs only", help: "The agent may run when its swarm starts; no agent can launch it." },
        { id: "subagent", label: "Launched only", help: "Other agents may launch it; it never starts a run by itself." },
        { id: "all", label: "Both", help: "The agent may start a run and may be launched." },
      ],
      presets: { littlewhale: "all", deepseek: "all", kilo: "all", unsloth: "primary" },
      from: { deepseek: "agent presets serve both roles", kilo: "agent mode: primary, subagent, all", unsloth: "one chat model, never launched" },
    },
    {
      id: "startAgents",
      kind: "select",
      label: "Agents that start",
      help: "Which agents run when the harness receives its first message: only the lead, or every agent marked to run when its swarm starts, in every swarm.",
      choices: [
        { id: "first", label: "The lead only", help: "Only the lead starts; the others run when launched." },
        { id: "all-marked", label: "Every marked agent", help: "Every agent marked “Run when the swarm starts”, in every swarm, starts with the lead's first message." },
      ],
      presets: { littlewhale: "all-marked", deepseek: "first", kilo: "first", unsloth: "first" },
      from: { deepseek: "one root session per SDK prompt", kilo: "default_agent: one session agent", unsloth: "one chat" },
    },
  ],
  behaviors: [
    { id: "root-persona-and-tools", text: "A root agent's first request carries its agent's prompt as the system message and offers only its agent's tools.", on: "scripted" },
    { id: "marked-agents-start", text: "Every agent of a swarm marked to run when the swarm starts starts as a root agent of its own, with its own prompt, on the lead's first message.", on: "scripted" },
    { id: "all-swarms-start", text: "A harness of two swarms starts the marked agents of both.", on: "scripted" },
    { id: "resume-keeps-preset", text: "A continued session runs the agent its log records, even when the definition's lead changed.", on: "scripted" },
    { id: "resume-keeps-model", text: "A model the lead chose with set_model is still its model after its session is continued.", on: "scripted" },
    { id: "subagent-mode-never-root", text: "An agent whose mode is subagent does not start with its swarm, even when marked.", on: "scripted" },
    { id: "primary-mode-not-launchable", text: "An agent whose mode is primary is not offered by the launch tool, and launching it is refused.", on: "scripted" },
  ],
  /**
   * The root row of the agent registry: every agent and swarm, the lead, and the agents that start besides it.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: { startAgents: string }, optionsFor: Function, paths: { environment: string }, routes: Record<string, string> }} input
   */
  compile({ definition, options, optionsFor, paths, routes = {} }) {
    const modeOf = (agent) => optionsFor(agent).agentMode ?? "all";
    const agents = agentRecords(definition, routes, modeOf);
    const lead = leadEntry(definition);
    const notes = [];
    if (lead && agents[lead.agentId]?.mode === "subagent") notes.push(leadModeNote(agents[lead.agentId].name));
    const roots = rootsToStart(definition, { startAgents: options.startAgents, modeOf: (agentId) => agents[agentId].mode });
    return {
      root: [{ id: "littlewhale-agents", name: PLUGIN, config: { agents, swarms: swarmRecords(definition), lead, roots, environment: paths.environment } }],
      notes,
    };
  },
};

export { AGENT_MODES, START_AGENTS };
