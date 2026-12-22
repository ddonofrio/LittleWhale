// The agent-definition rules, as plain functions of a checked definition: the code each agent goes by in tool calls,
// the unique name of each running instance, the models an agent may switch among, which agents start when a node
// starts, and which of the agents family's tools a swarm lets an agent have. plugin.mjs applies them in the
// runtime; nothing here starts an agent. Ported from web/swarm-harness.mjs (`instanceName`), web/public/swarm.js
// (`agentCodes`, `requiredTools`), and web/runtime/dsh-patch.mjs (`modelChoices`).
import { presetId } from "../../compile/baseline.mjs";

/** The name of the lead's instance, as DeepSeek Harness names a subagent tree's root (`ROOT_AGENT_NAME`). */
export const LEAD_NAME = "lead";

/**
 * An instance name, as DeepSeek Harness names subagents: lower-case letters, digits, and hyphens, starting with a
 * letter, at most 32 characters.
 */
export const NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** The longest agent code, so that `<code>-<n>` stays within a name's 32 characters. */
export const CODE_LENGTH = 26;

/** The values of the `agentMode` option. */
export const AGENT_MODES = ["primary", "subagent", "all"];

/** The values of the `startAgents` option. */
export const START_AGENTS = ["first", "all-marked"];

/**
 * Sent to the model when a requested instance name is malformed. From web/swarm-harness.mjs.
 */
export const INVALID_NAME_TEXT = "A name is lower-case letters, digits, and hyphens, starts with a letter, has at most 32 characters, and is not lead.";

/**
 * Sent to the model when a requested instance name is taken. From web/swarm-harness.mjs.
 * @param {string} name
 * @returns {string}
 */
export function nameTakenText(name) {
  return `Another agent is already named ${name}. Choose another name, or message that agent.`;
}

/**
 * The code an agent's name gives, before codes are made unique: the name in lower case with accents dropped, each
 * run of other characters a hyphen, starting with a letter, at most CODE_LENGTH characters; `agent` when nothing is
 * left.
 * @param {string} name
 * @returns {string}
 */
export function agentCode(name) {
  let code = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!code) return "agent";
  if (!/^[a-z]/.test(code)) code = `a-${code}`;
  return code.slice(0, CODE_LENGTH).replace(/-+$/, "");
}

/**
 * The code each agent goes by in tool calls, unique among the agents: its name's code (`agentCode`), and for an
 * agent whose code an earlier agent already has, that code with the next number no agent goes by (`coder-2`),
 * shortened to stay within CODE_LENGTH characters. An agent whose own code is free keeps it, wherever it stands.
 * @param {{ id: string, name: string }[]} agents
 * @returns {Map<string, string>} agent id → code
 */
export function agentCodes(agents) {
  const bases = agents.map((agent) => agentCode(agent.name ?? ""));
  const taken = new Set(bases);
  const codes = new Map();
  const claimed = new Set();
  agents.forEach((agent, index) => {
    const base = bases[index];
    if (!claimed.has(base)) {
      claimed.add(base);
      codes.set(agent.id, base);
      return;
    }
    for (let n = 2; ; n += 1) {
      const suffix = `-${n}`;
      const code = `${base.slice(0, CODE_LENGTH - suffix.length).replace(/-+$/, "")}${suffix}`;
      if (taken.has(code)) continue;
      taken.add(code);
      codes.set(agent.id, code);
      return;
    }
  });
  return codes;
}

/**
 * The name of a new instance of an agent, unique in the node: the name asked for, or the agent's code and the next
 * free number (`coder-1`, `coder-2`). Ported from web/swarm-harness.mjs.
 * @param {string} code  the agent's code
 * @param {Iterable<string>} taken  the names of the node's instances, running or not
 * @param {string} [requested]
 * @returns {{ ok: true, name: string } | { ok: false, code: "INVALID_NAME" | "NAME_TAKEN", message: string }}
 */
export function instanceName(code, taken, requested) {
  const names = new Set(taken);
  if (requested !== undefined) {
    if (!NAME.test(requested) || requested === LEAD_NAME) return { ok: false, code: "INVALID_NAME", message: INVALID_NAME_TEXT };
    if (names.has(requested)) return { ok: false, code: "NAME_TAKEN", message: nameTakenText(requested) };
    return { ok: true, name: requested };
  }
  for (let n = 1; ; n += 1) {
    const name = `${code.slice(0, CODE_LENGTH)}-${n}`;
    if (!names.has(name)) return { ok: true, name };
  }
}

/**
 * An agent's models as the runtime selects them and set_model offers them: ids unique among the agent's models
 * (the model id, or `<model id>@<route>` for a repeat), each with its runtime route. A model whose provider has no
 * route is left out. Ported from web/runtime/dsh-patch.mjs (`modelChoices`).
 * @param {import("../../definition/types.mjs").Agent} agent
 * @param {Record<string, string>} routes  provider id → runtime route name
 * @returns {{ id: string, name: string, providerId: string, provider: string, model: string, effort: string | null }[]}
 */
export function modelChoices(agent, routes) {
  const choices = [];
  for (const model of agent.models) {
    const provider = routes[model.providerId];
    if (!provider) continue;
    const taken = choices.some((choice) => choice.model === model.modelId);
    choices.push({
      id: taken ? `${model.modelId}@${provider}` : model.modelId,
      name: model.name ?? model.modelId,
      providerId: model.providerId,
      provider,
      model: model.modelId,
      effort: model.effort === "none" ? "off" : (model.effort ?? null),
    });
  }
  return choices;
}

/**
 * What the runtime knows of each agent: its preset, its code (unique among the definition's agents), name, the description other agents read, its mode, its models,
 * and, when its definition says, the agents it may launch.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {Record<string, string>} routes
 * @param {(agent: import("../../definition/types.mjs").Agent) => string} modeOf  the agent's `agentMode`
 * @returns {Record<string, { preset: string, code: string, name: string, description: string, mode: string, models: ReturnType<typeof modelChoices>, launches?: string[] }>}
 */
export function agentRecords(definition, routes, modeOf) {
  const codes = agentCodes(definition.agents);
  return Object.fromEntries(
    definition.agents.map((agent) => [
      agent.id,
      {
        preset: presetId(agent.id),
        code: codes.get(agent.id),
        name: agent.name,
        description: agent.toolDescription || agent.description || agent.name,
        mode: modeOf(agent),
        models: modelChoices(agent, routes),
        ...(agent.launches ? { launches: agent.launches } : {}),
      },
    ]),
  );
}

/**
 * The swarms as the runtime reads them.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @returns {{ id: string, name: string, agents: { agentId: string, startOnLaunch: boolean }[], subagents: object, messaging: boolean, switchModel: boolean, switchEffort: boolean }[]}
 */
export function swarmRecords(definition) {
  return definition.swarms.map((swarm) => ({
    id: swarm.id,
    name: swarm.name,
    agents: swarm.agents.map((member) => ({ agentId: member.agentId, startOnLaunch: member.startOnLaunch === true })),
    subagents: { ...swarm.subagents },
    messaging: swarm.messaging,
    switchModel: swarm.switchModel,
    switchEffort: swarm.switchEffort,
  }));
}

/**
 * The lead and the swarm it starts in: the first agent, in swarm order, that starts on launch and has a model (as
 * definition/check.mjs `leadOf` chooses it).
 * @param {import("../../definition/types.mjs").Definition} definition
 * @returns {{ agentId: string, swarmId: string } | null}
 */
export function leadEntry(definition) {
  for (const swarm of definition.swarms) {
    for (const member of swarm.agents) {
      if (!member.startOnLaunch) continue;
      const agent = definition.agents.find((item) => item.id === member.agentId);
      if (agent?.models.length) return { agentId: agent.id, swarmId: swarm.id };
    }
  }
  return null;
}

/**
 * The agents, besides the lead, that start as root agents when the lead receives its first message: under
 * `all-marked`, every agent of every swarm marked to run when its swarm starts that has a model and may be a root;
 * under `first`, none. An agent marked in two swarms starts once for each.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {{ startAgents: string, modeOf: (agentId: string) => string }} input
 * @returns {{ agentId: string, swarmId: string }[]}
 */
export function rootsToStart(definition, { startAgents, modeOf }) {
  if (startAgents !== "all-marked") return [];
  const lead = leadEntry(definition);
  const roots = [];
  for (const swarm of definition.swarms) {
    for (const member of swarm.agents) {
      if (!member.startOnLaunch) continue;
      if (lead && member.agentId === lead.agentId && swarm.id === lead.swarmId) continue;
      const agent = definition.agents.find((item) => item.id === member.agentId);
      if (!agent?.models.length || modeOf(agent.id) === "subagent") continue;
      roots.push({ agentId: agent.id, swarmId: swarm.id });
    }
  }
  return roots;
}

/**
 * The swarms an agent belongs to.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {string} agentId
 * @returns {import("../../definition/types.mjs").Swarm[]}
 */
export function swarmsOf(definition, agentId) {
  return definition.swarms.filter((swarm) => swarm.agents.some((member) => member.agentId === agentId));
}

/**
 * The agents an agent may launch in a swarm, in the swarm's order: those the swarm lets be launched, of which only
 * the ones the agent's own definition names, when it names any (`launches`).
 * @param {{ subagents: { enabled: boolean, agentIds: string[] } }} swarm
 * @param {{ launches?: string[] } | null} [caller]  the agent's definition or record; none for any agent of the swarm
 * @returns {string[]}
 */
export function launchIds({ subagents }, caller = null) {
  if (!subagents.enabled) return [];
  return caller?.launches ? subagents.agentIds.filter((id) => caller.launches.includes(id)) : [...subagents.agentIds];
}

/** Whether an agent's own definition keeps it from launching any agent its swarm lets be launched. */
const launchesNone = (swarm, agent) => Boolean(swarm.subagents.enabled && agent.launches && !launchIds(swarm, agent).length);

/**
 * The agents family's tools a swarm lets one of its agents have, in order: listing the swarm's agents always;
 * switching its model when the swarm allows it and the agent has more than one; setting its effort when the swarm
 * allows it; launching, waiting for, and stopping subagents when the swarm allows subagents, the launch
 * itself only when the agent may launch some agent; waiting when it
 * allows messaging; messaging when it allows messaging. `structured_output` is a launched agent's, whatever its
 * swarm. Ported from web/public/swarm.js (`requiredTools`).
 * @param {import("../../definition/types.mjs").Swarm} swarm
 * @param {import("../../definition/types.mjs").Agent} agent
 * @returns {string[]}
 */
export function swarmTools(swarm, agent) {
  const { enabled } = swarm.subagents;
  const wanted = [
    "list_agents",
    swarm.switchModel && agent.models.length > 1 && "set_model",
    swarm.switchEffort && "set_reasoning_effort",
    enabled && !launchesNone(swarm, agent) && "subagent",
    enabled && "subagent_fork",
    enabled && "list_subagent_models",
    (enabled || swarm.messaging) && "wait_agent",
    enabled && "interrupt_agent",
    swarm.messaging && "send_message",
    "structured_output",
  ];
  return [...new Set(wanted.filter(Boolean))];
}

/**
 * Why a swarm keeps one of the agents family's tools from an agent, as the sentence a note gives after "the tool
 * … is not offered to …: ", or null when one of the agent's swarms allows it.
 * @param {string} toolId
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {import("../../definition/types.mjs").Agent} agent
 * @returns {string | null}
 */
export function swarmRefusal(toolId, definition, agent) {
  const swarms = swarmsOf(definition, agent.id);
  if (!swarms.length) return toolId === "structured_output" ? null : "it is in no swarm";
  if (swarms.some((swarm) => swarmTools(swarm, agent).includes(toolId))) return null;
  if (toolId === "subagent" && swarms.some((swarm) => launchesNone(swarm, agent))) return "it may launch none of the agents its swarm lets be launched";
  return REFUSALS[toolId] ?? "its swarm does not allow it";
}

/** The reason a swarm withholds each tool, for the note that names it. */
const REFUSALS = {
  set_model: "its swarm does not let agents switch their own model, or it has only one model",
  set_reasoning_effort: "its swarm does not let agents set their own reasoning effort",
  subagent: "its swarm does not let agents launch subagents",
  subagent_fork: "its swarm does not let agents launch subagents",
  list_subagent_models: "its swarm does not let agents launch subagents",
  wait_agent: "its swarm lets agents neither launch subagents nor message each other",
  interrupt_agent: "its swarm does not let agents launch subagents",
  send_message: "its swarm does not let agents message each other",
};
