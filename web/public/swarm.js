// A swarm's definition, shared by the server and the browser: what a saved swarm holds, which tools each of its
// agents needs for what the swarm lets it do, and which agents it may launch. A swarm is one or more agents and
// what they may do together: switch their own model and reasoning effort, launch subagents, message each other,
// and read or write each other's memories. See web/README.md, "Swarms".

/**
 * A swarm's memories and the access an agent can be given to each. Listing the swarm's agents is not here: every
 * agent of a swarm can.
 *   Full Context       read: load another agent's whole context; write: hand one's own to another agent, or reset it
 *   Compacted Context  the same, with the context compacted first
 *   Dialogue           read another agent's visible conversation; an agent writes its own by speaking
 *   Episodic Memory    the swarm's key-value memory; read: read keys and be told of changes; write: set and delete keys
 *   Plans              read: read the other agents' plans and goals; write: set one's own
 */
export const MEMORY_TYPES = [
  { id: "fullContext", label: "Full Context", access: ["read", "write", "readwrite"] },
  { id: "compactedContext", label: "Compacted Context", access: ["read", "write", "readwrite"] },
  { id: "dialogue", label: "Dialogue", access: ["read"] },
  { id: "episodic", label: "Episodic Memory", access: ["read", "write", "readwrite"] },
  { id: "plans", label: "Plans", access: ["read", "write", "readwrite"] },
];

export const ACCESS_LABELS = { none: "None", read: "Read", write: "Write", readwrite: "Read & Write" };

export const LIMITS = { name: 80, agents: 32, parallel: { min: 1, max: 16, default: 1 }, serial: { min: 1, max: 100, default: 4 } };

// The tool library files behind each capability. Launching, waiting, stopping, messaging, and listing are DeepSeek
// Harness's own subagent tools; the rest are LittleWhale's.
export const TOOLS = {
  listAgents: "vendor/deepseek-harness/agents/list-agents.json",
  subagent: "vendor/deepseek-harness/agents/subagent.json",
  waitAgent: "vendor/deepseek-harness/agents/wait-agent.json",
  interruptAgent: "vendor/deepseek-harness/agents/interrupt-agent.json",
  sendMessage: "vendor/deepseek-harness/agents/send-message.json",
  setModel: "littlewhale/agents/set-model.json",
  setEffort: "littlewhale/agents/set-reasoning-effort.json",
  readContext: "littlewhale/memory/read-context.json",
  writeContext: "littlewhale/memory/write-context.json",
  resetContext: "littlewhale/memory/reset-context.json",
  readCompactedContext: "littlewhale/memory/read-compacted-context.json",
  writeCompactedContext: "littlewhale/memory/write-compacted-context.json",
  readDialogue: "littlewhale/memory/read-dialogue.json",
  memoryRead: "littlewhale/memory/memory-read.json",
  memoryWrite: "littlewhale/memory/memory-write.json",
  memoryDelete: "littlewhale/memory/memory-delete.json",
  readPlans: "littlewhale/planning/read-plans.json",
  setPlan: "vendor/deepseek-harness/planning/todo-write.json",
};

// Tools of other harnesses that do the same job, so an agent that has one needs no other.
const EQUIVALENT = {
  [TOOLS.subagent]: ["vendor/kilo/agents/task.json"],
  [TOOLS.setPlan]: [
    "vendor/kilo/planning/todowrite.json",
    "vendor/kilo/planning/goal.json",
    "vendor/deepseek-harness/planning/create-goal.json",
  ],
};

const UUID = /^[a-f0-9-]{36}$/;
/** The most access an agent can have to each memory: what an agent has until the swarm says otherwise. */
export const FULL_MEMORY = Object.fromEntries(MEMORY_TYPES.map((type) => [type.id, type.access.at(-1)]));

/**
 * Check and complete a swarm's fields; null when they are not well formed. What a swarm leaves out takes its
 * default: agents may switch their own model and effort and message each other, each agent has the most access to
 * every memory, and subagents are off. Agents repeat once. With
 * `knownAgentIds`, agents that are not among them are dropped. The rules a swarm always keeps are applied, not
 * rejected: the only agent starts with the swarm, among several at least one does (the first), and the agents
 * that can be launched are agents of the swarm, at least one (the first).
 * @param {unknown} value
 * @param {Set<string>} [knownAgentIds]
 */
export function normalizeSwarm(value, knownAgentIds) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { name = "", agents = [], switchModel = true, switchEffort = true, subagents = {}, messaging = true } = value;
  if (typeof name !== "string" || name.length > LIMITS.name) return null;
  if (typeof switchModel !== "boolean" || typeof switchEffort !== "boolean" || typeof messaging !== "boolean") return null;
  if (!Array.isArray(agents) || agents.length > LIMITS.agents) return null;
  if (!subagents || typeof subagents !== "object" || Array.isArray(subagents)) return null;

  const members = [];
  for (const member of agents) {
    if (!member || typeof member !== "object" || typeof member.agentId !== "string" || !UUID.test(member.agentId)) return null;
    const memory = toMemory(member.memory);
    if (!memory) return null;
    if (member.startOnLaunch !== undefined && typeof member.startOnLaunch !== "boolean") return null;
    if (members.some((known) => known.agentId === member.agentId)) continue;
    if (knownAgentIds && !knownAgentIds.has(member.agentId)) continue;
    members.push({ agentId: member.agentId, startOnLaunch: member.startOnLaunch === true, memory });
  }
  if (members.length && !members.some((member) => member.startOnLaunch)) members[0].startOnLaunch = true;

  const { enabled = false, agentIds = [], parallel = LIMITS.parallel.default, serial = LIMITS.serial.default, stopOthers = false } = subagents;
  if (typeof enabled !== "boolean" || typeof stopOthers !== "boolean") return null;
  if (!within(parallel, LIMITS.parallel) || !within(serial, LIMITS.serial)) return null;
  if (!Array.isArray(agentIds) || !agentIds.every((id) => typeof id === "string")) return null;
  const launchable = [...new Set(agentIds)].filter((id) => members.some((member) => member.agentId === id));
  if (!launchable.length && members.length) launchable.push(members[0].agentId);

  return {
    name: name.trim() || "New Swarm",
    agents: members,
    switchModel,
    switchEffort,
    subagents: { enabled, agentIds: launchable, parallel, serial, stopOthers },
    messaging,
  };
}

function within(n, { min, max }) {
  return Number.isInteger(n) && n >= min && n <= max;
}

function toMemory(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const memory = {};
  for (const type of MEMORY_TYPES) {
    const access = value[type.id] ?? FULL_MEMORY[type.id];
    if (access !== "none" && !type.access.includes(access)) return null;
    memory[type.id] = access;
  }
  return memory;
}

/** Whether an agent of the swarm may "read" or "write" one of its memories. */
export function hasAccess(swarm, agentId, memoryType, operation) {
  const access = swarm.agents.find((member) => member.agentId === agentId)?.memory[memoryType] ?? "none";
  return access === operation || access === "readwrite";
}

/** Whether switching models means anything in this swarm: one of its agents has more than one model. */
export function canSwitchModel(swarm, agents) {
  return agents.some((agent) => agent.models.length > 1 && swarm.agents.some((member) => member.agentId === agent.id));
}

/**
 * Whether setting the reasoning effort means anything: `levelCounts` holds, for each model of the swarm's agents,
 * how many effort levels it offers, or null when that is not known (its provider is offline).
 */
export function canSetEffort(levelCounts) {
  return levelCounts.some((count) => count === null || count > 1);
}

/**
 * The tools an agent needs for what the swarm lets it do, in order. Each is `{add, anyOf}`: the agent needs one
 * of `anyOf`, and `add` is the one to give it when it has none.
 * @param {{ effortAgents?: Set<string> }} [options]  the agents whose models offer more than one effort level,
 *   when that is known; otherwise every agent is taken to.
 */
export function requiredTools(swarm, agent, { effortAgents } = {}) {
  const member = swarm.agents.find((item) => item.agentId === agent.id);
  if (!member) return [];
  const can = (type, operation) => hasAccess(swarm, agent.id, type, operation);
  const writesContext = can("fullContext", "write") || can("compactedContext", "write");
  const wanted = [
    TOOLS.listAgents,
    swarm.switchModel && agent.models.length > 1 && TOOLS.setModel,
    swarm.switchEffort && (!effortAgents || effortAgents.has(agent.id)) && TOOLS.setEffort,
    swarm.subagents.enabled && TOOLS.subagent,
    (swarm.subagents.enabled || swarm.messaging) && TOOLS.waitAgent,
    swarm.subagents.enabled && TOOLS.interruptAgent,
    swarm.messaging && TOOLS.sendMessage,
    can("fullContext", "read") && TOOLS.readContext,
    can("fullContext", "write") && TOOLS.writeContext,
    can("fullContext", "write") && TOOLS.resetContext,
    can("compactedContext", "read") && TOOLS.readCompactedContext,
    can("compactedContext", "write") && TOOLS.writeCompactedContext,
    writesContext && TOOLS.resetContext,
    can("dialogue", "read") && TOOLS.readDialogue,
    can("episodic", "read") && TOOLS.memoryRead,
    can("episodic", "write") && TOOLS.memoryWrite,
    can("episodic", "write") && TOOLS.memoryDelete,
    can("plans", "read") && TOOLS.readPlans,
    can("plans", "write") && TOOLS.setPlan,
  ];
  return [...new Set(wanted.filter(Boolean))].map((add) => ({ add, anyOf: [add, ...(EQUIVALENT[add] ?? [])] }));
}

/**
 * What the swarm's agents lack: `[{agentId, name, tools}]`, one entry per agent missing tools, `tools` being the
 * library tools to add to it.
 */
export function missingTools(swarm, agents, options) {
  const lacking = [];
  for (const agent of agents) {
    const tools = requiredTools(swarm, agent, options)
      .filter((need) => !need.anyOf.some((path) => agent.tools.includes(path)))
      .map((need) => need.add);
    if (tools.length) lacking.push({ agentId: agent.id, name: agent.name, tools });
  }
  return lacking;
}

/**
 * The code each agent goes by in tool calls: its name in lower case, letters and digits joined by hyphens, and a
 * number after it when another agent already has that code.
 * @returns {Map<string, string>} agent id → code
 */
export function agentCodes(agents) {
  const codes = new Map();
  const taken = new Set();
  for (const agent of agents) {
    const base = agent.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "agent";
    let code = base;
    for (let n = 2; taken.has(code); n += 1) code = `${base}-${n}`;
    taken.add(code);
    codes.set(agent.id, code);
  }
  return codes;
}

/**
 * The agents an agent of the swarm may launch, as the launch tool shows them: each by its code, with its
 * description for tools, or its description when it has none. Empty while the swarm does not allow subagents.
 */
export function launchableAgents(swarm, agents) {
  if (!swarm.subagents.enabled) return [];
  const members = agents.filter((agent) => swarm.agents.some((member) => member.agentId === agent.id));
  const codes = agentCodes(members);
  return swarm.subagents.agentIds
    .map((id) => members.find((agent) => agent.id === id))
    .filter(Boolean)
    .map((agent) => ({ agentId: agent.id, code: codes.get(agent.id), name: agent.name, description: agent.toolDescription || agent.description }));
}
