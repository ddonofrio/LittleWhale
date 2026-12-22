// The agents family: launching subagents (`subagent`, `subagent_fork`, `list_subagent_models`), messaging between
// the agents of a run (`send_message`, `list_agents`, `wait_agent`, `interrupt_agent`), an agent's own model and
// effort (`set_model`, `set_reasoning_effort`), and `structured_output`, which DeepSeek Harness gives a subagent
// launched with an output schema. The family's plugin (plugin.mjs) registers the tools in the agent's preset; the
// subagents, agent-messaging, and agent-definition features do the work. A swarm decides which of the tools its
// agents get (features/agent-definition/rules.mjs `swarmTools`); the harness's subagent options decide the rest.
import { modelChoices, swarmRefusal } from "../../features/agent-definition/rules.mjs";
import { launchableOf, launchableText } from "../../features/subagents/rules.mjs";
import { agentRecords, swarmsOf } from "../../features/agent-definition/rules.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

const live = { id: "live", on: "live" };

/**
 * Why the harness's subagent options keep a tool from every agent, or null.
 * @param {string} toolId
 * @param {Record<string, any>} subagents  the subagents feature's options
 * @returns {string | null}
 */
export function optionRefusal(toolId, subagents) {
  if (toolId === "subagent_fork" && subagents.childContext === "fresh") return "the harness's subagent context is fresh";
  if (toolId === "list_subagent_models" && subagents.childModelChoice !== "caller-may-pick") return "the harness does not let a caller pick a subagent's model";
  if ((toolId === "subagent" || toolId === "subagent_fork") && subagents.maxDepth === 0) return "the harness's delegation depth is 0";
  return null;
}

/**
 * Every model of the harness a caller may run a subagent on: each agent's models, once each.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {Record<string, string>} routes
 */
export function harnessModels(definition, routes) {
  const seen = new Set();
  const models = [];
  for (const agent of definition.agents) {
    for (const model of agent.models) {
      const key = `${model.providerId}/${model.modelId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      models.push(model);
    }
  }
  return modelChoices({ models }, routes);
}

export default {
  id: "agents",
  title: "Agents",
  tools: [
    { id: "subagent", when: "its swarm lets agents launch subagents, it may launch one of them, and the delegation depth is above 0 (subagents maxDepth)", classes: [{ id: "valid", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "refused", on: "scripted" }, { id: "background", on: "scripted" }, { id: "resume", on: "scripted" }, live] },
    { id: "subagent_fork", when: "its swarm lets agents launch subagents, the delegation depth is above 0, and a subagent may start from its caller's context (subagents childContext is not fresh)", classes: [{ id: "valid", on: "scripted" }, { id: "refused", on: "scripted" }, live] },
    { id: "list_subagent_models", when: "its swarm lets agents launch subagents and a caller may pick a subagent's model (subagents childModelChoice)", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "unknown-model", on: "scripted" }, live] },
    { id: "send_message", when: "its swarm lets agents message each other", classes: [{ id: "valid", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "unknown-agent", on: "scripted" }, live] },
    { id: "list_agents", when: "it is in a swarm", readOnly: true, classes: [{ id: "valid", on: "scripted" }, live] },
    { id: "wait_agent", when: "its swarm lets agents launch subagents or message each other", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "timeout", on: "scripted" }, live] },
    { id: "interrupt_agent", when: "its swarm lets agents launch subagents", classes: [{ id: "valid", on: "scripted" }, { id: "refused", on: "scripted" }, live] },
    { id: "structured_output", when: "it runs as a subagent whose caller asked for a structured result (an output schema)", classes: [{ id: "valid", on: "scripted" }, live] },
    { id: "set_model", when: "its swarm lets agents switch their own model and it has more than one model", classes: [{ id: "valid", on: "scripted" }, { id: "unknown-model", on: "scripted" }, live] },
    // The scripted model's routes report no reasoning levels, so a valid level is tested on a live model.
    { id: "set_reasoning_effort", when: "its swarm lets agents set their own reasoning effort", classes: [{ id: "valid", on: "live" }, { id: "unknown-level", on: "scripted" }, live] },
  ],
  /**
   * The family's row in one agent's preset, the tools it offers, and a note for each tool the agent was given
   * that its swarm or the harness withholds.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any>, routes?: Record<string, string> }} input
   */
  compile({ definition, agent, tools, options, routes = {} }) {
    const subagents = options.subagents;
    const notes = [];
    const offered = [];
    for (const id of tools) {
      const reason = swarmRefusal(id, definition, agent) ?? optionRefusal(id, subagents);
      if (reason) notes.push(`The tool ${id} is not offered to ${agent.name}: ${reason}.`);
      else offered.push(id);
    }
    const modeOf = (item) => definition.agentOptions?.[item.id]?.["agent-definition"]?.agentMode ?? options["agent-definition"]?.agentMode ?? "all";
    const records = agentRecords(definition, routes, modeOf);
    // The agents the launch tool lists: those any of the agent's swarms, and its own definition, let it launch.
    const launchable = [];
    for (const swarm of swarmsOf(definition, agent.id)) {
      for (const entry of launchableOf(swarm, records, agent)) if (!launchable.some((item) => item.agentId === entry.agentId)) launchable.push(entry);
    }
    const registered = offered.filter((id) => id !== "structured_output");
    const preset = registered.length
      ? [
          {
            id: "littlewhale-agent-tools",
            name: PLUGIN,
            config: {
              agentId: agent.id,
              tools: registered,
              launchable: launchable.map(({ agentId, code }) => ({ agentId, code })),
              launchableText: launchableText(launchable),
              launchLimit: swarmsOf(definition, agent.id).some((swarm) => swarm.subagents.enabled && swarm.subagents.serial !== null),
              structured: launchable.some((entry) => definition.agents.find((item) => item.id === entry.agentId)?.tools.includes("structured_output")),
              maxDepth: subagents.maxDepth,
              childContext: subagents.childContext,
              subagentResult: subagents.subagentResult,
              childModelChoice: subagents.childModelChoice,
              resumeChild: subagents.resumeChild,
              models: records[agent.id].models,
              harnessModels: harnessModels(definition, routes),
            },
          },
        ]
      : [];
    return { preset, surface: Object.fromEntries(offered.map((id) => [id, { from: id }])), notes };
  },
};
