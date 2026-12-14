// The tool-aliases feature: tools made to the measure of how a model calls them. An alias is offered to an agent
// under its own name, description and parameters, and a call of it runs another tool of the agent, the target, with
// arguments filled from templates; with `replaces` the target is left out of what the agent is offered. Each alias
// declares itself as its target (`declareTools`), so every feature that judges a call from its tool's declaration
// judges an alias's call as its target's call. The rules are rules.mjs; plugin.mjs registers the aliases in the
// agent's preset and runs their targets; the gateway transform here leaves replaced targets out of the agent's
// requests.
import { presetId } from "../../compile/baseline.mjs";
import { aliasesOf, declarationOf, FIELD, hiddenOf, withoutTools } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The gateway transform: a request of an agent whose aliases replace tools does not offer those tools. */
export const hideTransform = {
  id: "tool-aliases",
  applies: (context) => Array.isArray(context.fields?.[FIELD]?.hide) && context.fields[FIELD].hide.length > 0,
  request: (body, context) => withoutTools(body, context.fields[FIELD].hide),
};

export default {
  id: "tool-aliases",
  title: "Tool aliases",
  summary: "Tools under the name and parameters a model calls them by, each running another tool of the agent.",
  options: [
    {
      id: "aliases",
      kind: "rules",
      perAgent: true,
      label: "Tool aliases",
      help: "Each alias is a tool the agent is offered under its own name, description and parameters; a call of it runs the tool it calls, with that tool's arguments filled from templates such as \"pages/{title}.md\", where {title} is the alias's own argument. With Replaces, the tool it calls is no longer offered to the agent, so the number of tools it chooses among does not grow.",
      fields: [
        { id: "name", kind: "text", maxLength: 64, label: "Name" },
        { id: "description", kind: "text", label: "Description" },
        { id: "parameters", kind: "text", maxLength: 65_536, label: "Parameters (a JSON Schema whose type is \"object\")" },
        { id: "calls", kind: "text", maxLength: 128, label: "Tool it calls" },
        { id: "arguments", kind: "text", maxLength: 65_536, label: "Arguments (a JSON object of the tool's arguments to templates)" },
        { id: "replaces", kind: "toggle", label: "Replaces the tool it calls" },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "none", kilo: "none", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "offered", text: "An agent with an alias is offered it under its name, description and parameters, beside its other tools.", on: "scripted" },
    { id: "runs-target", text: "A call of an alias runs the tool it calls, with that tool's arguments filled from the templates, and the target's result is the alias's.", on: "scripted" },
    { id: "replaces-hidden", text: "With replaces, the tool an alias calls is left out of the agent's requests, and the alias still runs it.", on: "scripted" },
    { id: "target-policy", text: "The target's approvals, policies and guards apply to a call of the alias with the mapped arguments.", on: "scripted" },
    { id: "judged-as-target", text: "Every feature that judges a call from its tool's declaration (the permission rules with the mode's table and the risk classifier, the environment, the shell-command policy, network egress, plan mode) judges a call of an alias as the call of its target with the mapped arguments: it runs, asks, is refused or is hidden as that call would be, for the same reason, and a rule written for the target decides it.", on: "scripted" },
    { id: "asked-once", text: "A call of an alias that asks is asked about once: the approval given to it lets through the target's call it makes when that call asks the same, and a later call asks again.", on: "scripted" },
    { id: "target-failure", text: "A call of the target that fails is the alias's error result.", on: "scripted" },
    { id: "not-json-refused", text: "A rule whose parameters or arguments text is not JSON, or not of its shape, is refused when the node opens.", on: "scripted" },
  ],
  /**
   * What each alias of an agent declares: that it is another name for its target.
   * @param {{ optionsFor: (agent: object) => { aliases?: object[] }, families?: import("../../definition/types.mjs").ToolFamily[], agent: object }} input
   */
  declareTools({ optionsFor, families = [], agent }) {
    const toolIds = families.flatMap((family) => family.tools.map((tool) => tool.id));
    return Object.fromEntries(aliasesOf(optionsFor(agent).aliases ?? [], { agent, toolIds }).map((alias) => [alias.name, declarationOf(alias)]));
  },
  /**
   * The preset row and the tools of each agent with aliases, and the transform that hides replaced targets.
   * @param {{ definition: import("../../definition/types.mjs").Definition, optionsFor: (agent: object) => { aliases?: object[] }, families?: import("../../definition/types.mjs").ToolFamily[] }} input
   */
  compile({ definition, optionsFor, families = [] }) {
    const toolIds = families.flatMap((family) => family.tools.map((tool) => tool.id));
    const byAgent = new Map();
    for (const agent of definition.agents) {
      const aliases = aliasesOf(optionsFor(agent).aliases ?? [], { agent, toolIds });
      if (aliases.length) byAgent.set(agent.id, aliases);
    }
    if (!byAgent.size) return {};
    return {
      preset: (agent) => {
        const aliases = byAgent.get(agent.id);
        return aliases ? [{ id: "littlewhale-tool-aliases", name: PLUGIN, config: { preset: presetId(agent.id), aliases, hide: hiddenOf(aliases) } }] : [];
      },
      tools: (agent) => Object.fromEntries((byAgent.get(agent.id) ?? []).map((alias) => [alias.name, { from: alias.name }])),
      gateway: [...byAgent.values()].some((aliases) => hiddenOf(aliases).length) ? [hideTransform] : [],
    };
  },
};
