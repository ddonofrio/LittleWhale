// The environment feature: the folder a node's agents work in, and what happens when a tool call reaches outside
// it. Its one option, `outside`, refuses such a call, asks the user, or lets reads through and refuses writes. What a
// call reaches is read from its tool's declaration (`paths`, `urls`, `readOnly` in the family; a tool alias is
// declared as the tool it calls). The rule is rule.mjs; plugin.mjs applies it in the runtime.
import { toolDeclarations } from "../../definition/arguments.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The declarations of the tools some agent of the definition has, by tool id.
 * @param {{ agents: { tools: string[] }[] }} definition
 * @param {object[]} families
 * @returns {Record<string, object>}
 */
export function declaredTools(definition, families) {
  const all = toolDeclarations(families);
  const used = new Set((definition?.agents ?? []).flatMap((agent) => agent.tools ?? []));
  return Object.fromEntries(Object.entries(all).filter(([id]) => used.has(id)));
}

export default {
  id: "environment",
  title: "Environment",
  summary: "The folder the agents work in, and what happens when a tool call reaches outside it.",
  options: [
    {
      id: "outside",
      kind: "select",
      label: "Outside the folder",
      help: "What happens when a tool call names a path outside the environment's folder.",
      choices: [
        { id: "refuse", label: "Refuse", help: "The call is refused with a sentence naming the folder." },
        { id: "ask", label: "Ask", help: "The user is asked to allow the call once, or refuse it." },
        { id: "allow-reads", label: "Allow reads", help: "Reads pass; writes are refused." },
      ],
      presets: { littlewhale: "refuse", deepseek: "allow-reads", kilo: "ask", unsloth: "ask" },
      from: {
        deepseek: "workspace-write sandbox: reads anywhere, writes inside the workspace",
        kilo: "external directory permission (ask)",
        unsloth: "tool approval",
      },
    },
  ],
  behaviors: [
    { id: "inside-allowed", text: "A tool call inside the folder runs without asking, under every value of outside.", on: "scripted" },
    { id: "traversal-outside", text: "A relative path that climbs out of the folder (sub/../../x) is outside.", on: "scripted" },
    { id: "link-resolved", text: "A path through a link inside the folder that points outside it is outside.", on: "scripted" },
    { id: "glob-prefix", text: "A glob pattern whose fixed folder is outside (/etc/*) is outside.", on: "scripted" },
    { id: "declared-paths", text: "Every path argument a tool declares is checked, such as each of present's files[].path.", on: "scripted" },
    { id: "shell-workdir", text: "A shell command whose working folder is outside the folder is outside; the command's own text is left to the sandbox.", on: "scripted" },
    { id: "before-rules", text: "A call refused for reaching outside is refused even when every permission rule allows it.", on: "scripted" },
    { id: "always-folder", text: "Under ask with approval-flow, answering always for a path outside saves its folder, and a later call in that folder runs without asking.", on: "scripted" },
  ],
  /**
   * The root row that applies the rule, with each agent's tools' declarations by preset (its feature-registered
   * tools' included, such as an alias declared as the tool it calls), and the declarations of the tools the agents
   * have for an agent the node did not define.
   * @param {{ definition: { agents: { id: string, tools: string[] }[] }, options: { outside: string }, paths: { environment: string }, families?: object[], declarations: (agent: object) => Record<string, object> }} input
   */
  compile({ definition, options, paths, families = [], declarations }) {
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), declarations(agent)]));
    return { root: [{ id: "littlewhale-environment", name: PLUGIN, config: { folder: paths.environment, outside: options.outside, tools: declaredTools(definition, families), agents } }] };
  },
};
