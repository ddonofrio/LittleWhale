// Which of a swarm's memories an agent may read or write, as plain functions of a checked definition: the access a
// swarm's table gives each agent (`swarms[].agents[].memory`), the memory and operation each memory or planning
// tool needs, and why a tool is withheld from an agent. The memory and planning tool families withhold a tool with
// these; the feature's plugin reads the table to decide who hears of the episodic memory. Ported from
// web/public/swarm.js (`hasAccess`, `requiredTools`).

/**
 * What each tool needs: one of the listed `[memory, operation]` pairs. A tool not listed needs no access.
 * From web/public/swarm.js `requiredTools`: reset_context comes with write access to either context.
 */
export const TOOL_ACCESS = {
  memory_read: [["episodic", "read"]],
  memory_write: [["episodic", "write"]],
  memory_delete: [["episodic", "write"]],
  read_context: [["fullContext", "read"]],
  write_context: [["fullContext", "write"]],
  read_compacted_context: [["compactedContext", "read"]],
  write_compacted_context: [["compactedContext", "write"]],
  reset_context: [["fullContext", "write"], ["compactedContext", "write"]],
  read_dialogue: [["dialogue", "read"]],
  read_plans: [["plans", "read"]],
  todo_write: [["plans", "write"]],
};

/** How each memory is named in a sentence. */
const MEMORY_NAMES = {
  episodic: "Episodic Memory",
  fullContext: "Full Context",
  compactedContext: "Compacted Context",
  dialogue: "Dialogue",
  plans: "Plans",
};

/**
 * Whether an access value allows an operation: `readwrite` allows both.
 * @param {string | undefined} access  `none`, `read`, `write`, or `readwrite`
 * @param {"read" | "write"} operation
 * @returns {boolean}
 */
export function allows(access, operation) {
  return access === operation || access === "readwrite";
}

/**
 * The access table of one agent in each swarm it belongs to.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {string} agentId
 * @returns {Record<string, Record<string, string>>}  swarm id → memory → access
 */
export function accessOf(definition, agentId) {
  const tables = {};
  for (const swarm of definition.swarms) {
    const member = swarm.agents.find((item) => item.agentId === agentId);
    if (member) tables[swarm.id] = { ...member.memory };
  }
  return tables;
}

/**
 * The access tables of every agent in every swarm.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @returns {Record<string, Record<string, Record<string, string>>>}  swarm id → agent id → memory → access
 */
export function accessTables(definition) {
  return Object.fromEntries(definition.swarms.map((swarm) => [swarm.id, Object.fromEntries(swarm.agents.map((member) => [member.agentId, { ...member.memory }]))]));
}

/**
 * Whether one access table lets an agent use a tool.
 * @param {Record<string, string>} table  memory → access
 * @param {string} toolId
 * @returns {boolean}
 */
export function tableAllows(table, toolId) {
  const needs = TOOL_ACCESS[toolId];
  if (!needs) return true;
  return needs.some(([memory, operation]) => allows(table?.[memory], operation));
}

/**
 * The swarms whose table lets an agent use a tool, by id, in definition order.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {string} agentId
 * @param {string} toolId
 * @returns {string[]}
 */
export function swarmsAllowing(definition, agentId, toolId) {
  return Object.entries(accessOf(definition, agentId))
    .filter(([, table]) => tableAllows(table, toolId))
    .map(([swarmId]) => swarmId);
}

/**
 * Why a swarm keeps a memory or planning tool from an agent, as the sentence a note gives after "the tool … is not
 * offered to …: ", or null when one of its swarms allows it. An agent in no swarm may use the tools that need no
 * shared memory (todo_write: an agent's own plan); the others need a swarm.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {import("../../definition/types.mjs").Agent} agent
 * @param {string} toolId
 * @returns {string | null}
 */
export function accessRefusal(definition, agent, toolId) {
  const needs = TOOL_ACCESS[toolId];
  if (!needs) return null;
  const tables = accessOf(definition, agent.id);
  if (!Object.keys(tables).length) return toolId === "todo_write" ? null : "it is in no swarm";
  if (Object.values(tables).some((table) => tableAllows(table, toolId))) return null;
  const wanted = needs.map(([memory, operation]) => `${operation === "read" ? "Read" : "Write"} access to ${MEMORY_NAMES[memory]}`).join(" or ");
  return `its swarm does not give it ${wanted}`;
}
