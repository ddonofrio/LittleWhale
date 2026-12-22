// The environment-context feature: what an agent is told about where it works. The environment folder, as the only
// place to read and write, what the agent's commands may write and reach, and who approves actions, go in DeepSeek Harness's runtime context (a
// message after the history that is sent again only when it changes) or in Kilo Code's `<env>` block in the system
// prompt; reference folders are listed in the system prompt; Kilo Code's per-message details may close each user
// message. The texts are texts.mjs; plugin.mjs applies them in each agent's preset.
import { promptStyleOf } from "../system-prompt-assembly/style.mjs";
import { swarmsOf } from "../agent-definition/rules.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { asksByMode } from "./approvals.mjs";
import { BLOCKS, resolveReferences } from "./texts.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** An agent's own value of a feature's options, over the harness's. */
const optionsOf = (definition, agent, featureId) => ({ ...definition.options?.[featureId], ...definition.agentOptions?.[agent.id]?.[featureId] });

/** An agent's tools that run commands. */
const shellsOf = (tools) => Object.keys(tools).filter((id) => tools[id].commands?.length);

/** What an agent's commands may reach on the network. */
const egressOf = (definition, agent) => {
  const { shellNetwork, allowedHosts } = optionsOf(definition, agent, "network-egress");
  return { network: shellNetwork ?? "allow", hosts: [...(allowedHosts ?? [])] };
};

/** The agents with a shell that an agent may launch, each with its preset and what its commands reach. */
function launchesOf(definition, agent, declarations) {
  if (!agent.tools.includes("subagent")) return [];
  const ids = new Set(swarmsOf(definition, agent.id).flatMap(({ subagents }) => (subagents.enabled ? subagents.agentIds : [])));
  return definition.agents
    .filter((other) => ids.has(other.id) && optionsOf(definition, other, "agent-definition").agentMode !== "primary" && shellsOf(declarations(other)).length)
    .map((other) => ({ preset: presetIdOf(other.id), ...egressOf(definition, other) }));
}

export default {
  id: "environment-context",
  title: "Environment context",
  summary: "What an agent is told about where it works: the environment folder, approvals, reference folders, and per-message details.",
  options: [
    {
      id: "environmentBlock",
      kind: "select",
      perAgent: true,
      label: "Environment facts",
      help: "Where the agent reads that the environment folder is the only place to read and write, what the sandbox lets its commands, and those of the agents it launches, write and reach, and who approves its actions. The runtime context is sent again only when it changes, so the system prompt stays the same.",
      choices: [
        { id: "runtime-context", label: "Runtime context", help: "A message after the history, sent again only when a fact changes." },
        { id: "system-env", label: "<env> block in the system prompt", help: "Kilo Code's block: the model, the folder, whether it is a git repository, the platform." },
        { id: "off", label: "Off", help: "Only the working directory, which the runtime always sends." },
      ],
      presets: { littlewhale: "runtime-context", deepseek: "runtime-context", kilo: "system-env", unsloth: "off" },
      from: { deepseek: "runtime contexts: working directory, sandbox policy, approval policy", kilo: "<env> block", unsloth: "none" },
    },
    {
      id: "perMessageDetails",
      kind: "toggle",
      perAgent: true,
      advanced: true,
      label: "Details on each message",
      help: "Close each user message with Kilo Code's <environment_details>: the time it was sent, the working directory, and the environment folder.",
      presets: { littlewhale: false, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "<environment_details>" },
    },
    {
      id: "references",
      kind: "rules",
      maxItems: 32,
      label: "Reference folders",
      help: "Folders inside the environment the agents may read when they help, each with a name and what it holds. A folder outside the environment is refused when the harness opens.",
      fields: [
        { id: "name", kind: "text", maxLength: 64, label: "Name" },
        { id: "path", kind: "text", maxLength: 1024, label: "Folder", help: "Relative to the environment folder, or absolute inside it." },
        { id: "description", kind: "text", maxLength: 500, label: "What it holds" },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { kilo: "references" },
    },
  ],
  behaviors: [
    { id: "folder-in-context", text: "Under runtime-context, the runtime context after the user's message names the environment folder as the only place to read and write.", on: "scripted" },
    { id: "context-once", text: "A later step that changed nothing sends no new runtime context and the same system message.", on: "scripted" },
    { id: "git-line", text: "Under system-env, the <env> block says \"Is directory a git repo: yes\" when the environment holds .git, and \"no\" otherwise.", on: "scripted" },
    { id: "details-close-messages", text: "With perMessageDetails on, each user message ends with an <environment_details> part, and a later request repeats earlier messages byte for byte.", on: "scripted" },
    { id: "details-logged", text: "The details are logged as part of the user's message, so the session log holds what the model read.", on: "scripted" },
    { id: "approval-truth", text: "The runtime context says the user is asked when a call of the agent can ask and a client answers approvals, that such an action is refused when nobody answers, that the launching agent decides when the agents decide their approvals, and that nothing waits for approval when no rule of the harness can ask; it follows a change of the session's permission mode.", on: "scripted" },
    { id: "commands-truth", text: "The runtime context of an agent whose commands the operating system confines says that they write only inside the folder, that temporary files go in $TMPDIR, and what they reach on the network when that is not everything; an agent without a shell, or whose commands nothing confines, reads nothing of it. An agent that may launch others with such commands is told the same of theirs, its own shell or not.", on: "scripted" },
    { id: "reference-outside-refused", text: "A reference folder outside the environment stops the harness from opening, with an error naming it.", on: "scripted" },
    { id: "references-listed", text: "With reference folders set, the system prompt lists them: in Kilo Code's <available_references> under the kilo style, as a list otherwise.", on: "scripted" },
  ],
  /**
   * The row of each agent's preset, with its folder, its style, what the harness lets its calls ask and its commands
   * reach, whether the client answers approvals, and the references resolved. A reference outside the folder throws.
   * @param {{ definition: object, options: { references: object[] }, optionsFor: (agent: object) => object, paths: { environment: string },
   *   client?: { approvals?: boolean }, platform?: string, routes?: Record<string, string> }} input
   */
  compile({ definition, options, optionsFor, paths, client = {}, platform = process.platform, routes = {}, declarations = () => ({}) }) {
    const references = resolveReferences(options.references ?? [], paths.environment);
    const providers = Object.fromEntries(Object.entries(routes).map(([providerId, route]) => [route, providerId]));
    return {
      preset(agent) {
        const own = optionsFor(agent);
        const block = BLOCKS.includes(own.environmentBlock) ? own.environmentBlock : "off";
        if (block === "off" && !own.perMessageDetails && !references.length) return [];
        const flow = definition.options?.["approval-flow"] ?? {};
        const tools = declarations(agent);
        return [{
          id: "littlewhale-environment-context",
          name: PLUGIN,
          config: {
            asks: asksByMode({ definition, agent, declarations: tools }),
            flow: { approvalsDecidedBy: flow.approvalsDecidedBy ?? "user", noAnswererBehavior: flow.noAnswererBehavior ?? "reject", subagentApprovals: flow.subagentApprovals ?? "forward" },
            shells: shellsOf(tools),
            browser: agent.tools.includes("browser_navigate"),
            ...egressOf(definition, agent),
            launches: launchesOf(definition, agent, declarations),
            block,
            details: own.perMessageDetails === true,
            references,
            style: promptStyleOf(definition, agent),
            folder: paths.environment,
            approvals: client.approvals === true,
            platform,
            providers,
          },
        }];
      },
    };
  },
};
