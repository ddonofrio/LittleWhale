// The research family: `deep_research`, which hands a question to a research run. A tool plugin in each agent's
// preset (tool-plugin.mjs) registers the tool; one root plugin runs the runs (plugin.mjs), searching through the
// web-search feature's backend and reading pages with DeepSeek Harness's HTTP fetcher. The deep-research-mode
// feature's options decide whether an agent is offered the tool and the run's budgets; the web-search feature's,
// where it searches; the network-egress feature's, the agent's website policy. A plan that needs the user's approval needs a client that answers questions.
import { providerAddress } from "../../compile/providers.mjs";
import { isLocalAddress } from "../../features/compaction-strategy/rules.mjs";
import { researchOptions } from "../../features/deep-research-mode/rules.mjs";
import { NETWORK_DENIED, searchRefusal, searchSettings, webPolicy } from "../../features/web-search/rules.mjs";
import { presetIdOf } from "../../features/provider-connections/agent-models.mjs";

/** The root plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The tool plugin's file URL. */
export const TOOL_PLUGIN = new URL("./tool-plugin.mjs", import.meta.url).href;

/**
 * Why an agent is not offered deep_research, as the end of the sentence "The tool deep_research is not offered to
 * X: ", or null.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {import("../../definition/types.mjs").Agent} agent
 * @param {Record<string, any>} options
 * @param {{ questions?: boolean }} client
 * @returns {string | null}
 */
export function researchRefusal(definition, agent, options, client) {
  const own = researchOptions(definition, agent, options);
  if (!own.deepResearch) return "Deep Research is off for it (deep-research-mode deepResearch)";
  if (own.researchPlanApproval && !client?.questions) return "its research plans need the user's approval, and this node's client does not answer questions (turn researchPlanApproval off to research unattended)";
  if (webPolicy(definition, agent, options).network === "deny") return NETWORK_DENIED;
  return searchRefusal(searchSettings(definition, agent, options));
}

/**
 * What the root plugin knows of each agent that is offered deep_research, by preset id.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {Record<string, any>} options
 * @param {{ questions?: boolean }} client
 * @returns {Record<string, object>}
 */
export function researchTable(definition, options, client) {
  const table = {};
  for (const agent of definition.agents) {
    if (!agent.tools?.includes("deep_research") || researchRefusal(definition, agent, options, client)) continue;
    const own = researchOptions(definition, agent, options);
    const provider = definition.providers?.find((item) => item.id === agent.models?.[0]?.providerId);
    table[presetIdOf(agent.id)] = {
      maxSteps: own.researchMaxSteps,
      maxSources: own.researchMaxSources,
      reportMaxTokens: own.researchReportMaxTokens,
      approval: own.researchPlanApproval,
      policy: webPolicy(definition, agent, options).policy,
      settings: searchSettings(definition, agent, options),
      local: provider ? isLocalAddress(providerAddress(provider)) : false,
      contextWindow: agent.models?.[0]?.contextWindow ?? null,
      instructions: typeof agent.prompt === "string" ? agent.prompt : "",
    };
  }
  return table;
}

export default {
  id: "research",
  title: "Research",
  tools: [
    {
      id: "deep_research", when: "Deep Research is on for it (deep-research-mode deepResearch), its network is not denied, and its client answers questions when research plans need the user's approval", readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A run that gathers nothing stores Research failed with the reason.
        { id: "failure", on: "scripted" },
        // Off, without a client that answers questions, or with the network denied, the tool is not offered.
        { id: "unavailable", on: "scripted" },
        // A second call while a run is under way is refused; the budgets of steps and sources hold.
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The root row that runs research, and the tool's row in this agent's preset; or a note when the agent is not
   * offered the tool.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any>, client?: { questions?: boolean } }} input
   */
  compile({ definition, agent, tools, options, client = {} }) {
    const refusal = researchRefusal(definition, agent, options, client);
    if (refusal) return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name ?? agent.id}: ${refusal}.`) };
    return {
      root: [{ id: "littlewhale-research", name: PLUGIN, config: { agents: researchTable(definition, options, client) } }],
      preset: [{ id: "littlewhale-research-tool", name: TOOL_PLUGIN, config: { preset: presetIdOf(agent.id) } }],
      surface: { deep_research: { from: "deep_research" } },
    };
  },
};
