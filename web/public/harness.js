// A harness's saved shape, shared by the server and the browser. A harness runs one or more swarms (swarm.js) with
// a value for every option of Little Whale Harness, the engine: `options` holds them by feature and option, and
// `agentOptions` an agent's own values of the options that may differ per agent. A harness holds values, not a
// preset; the options themselves are the engine's (harness-options.js). See web/README.md, "Harnesses".
//
//   { name, swarmIds: [...], options: { "<feature id>": { "<option id>": value } },
//     agentOptions: { "<agent id>": { "<feature id>": { "<option id>": value } } } }

export const LIMITS = { name: 80, swarms: 16 };

const UUID = /^[a-f0-9-]{36}$/;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** `{ <feature id>: { <option id>: value } }`, the values unchecked. */
const isOptionMap = (value) => isObject(value) && Object.values(value).every(isObject);

/**
 * Whether a stored harness has the shape saved before the engine's options: a `preset`, `run` options, and a
 * `compaction`, and no `options`. harness-definition.mjs's `convertOldHarness` turns it into the new shape.
 */
export function isOldHarness(value) {
  return isObject(value) && !Object.hasOwn(value, "options") && ["preset", "run", "compaction"].some((key) => Object.hasOwn(value, key));
}

/**
 * Check a harness's fields and copy them; null when they are not well formed. Swarms repeat once. With `known`,
 * swarms and agents that do not exist are dropped. Option values are not checked here: the server checks them with
 * the engine, and completes them (harness-options.js, `completeOptions`).
 * @param {unknown} value
 * @param {{ swarmIds?: Set<string>, agentIds?: Set<string> }} [known]
 * @returns {{ name: string, swarmIds: string[], options: object, agentOptions: object } | null}
 */
export function normalizeHarness(value, known = {}) {
  if (!isObject(value)) return null;
  const { name = "", swarmIds = [], options = {}, agentOptions = {} } = value;
  if (typeof name !== "string" || name.length > LIMITS.name) return null;
  if (!Array.isArray(swarmIds) || swarmIds.length > LIMITS.swarms) return null;
  if (!swarmIds.every((id) => typeof id === "string" && UUID.test(id))) return null;
  if (!isOptionMap(options) || !isObject(agentOptions)) return null;
  const own = {};
  for (const [agentId, values] of Object.entries(agentOptions)) {
    if (!UUID.test(agentId) || !isOptionMap(values)) return null;
    if (!known.agentIds || known.agentIds.has(agentId)) own[agentId] = structuredClone(values);
  }
  return {
    name: name.trim() || "New Harness",
    swarmIds: [...new Set(swarmIds)].filter((id) => !known.swarmIds || known.swarmIds.has(id)),
    options: structuredClone(options),
    agentOptions: own,
  };
}

/** The agents of a harness's swarms, each once, in the order the swarms list them. */
export function harnessAgentIds(harness, swarms) {
  const ids = [];
  for (const swarmId of harness.swarmIds) {
    for (const member of swarms.find((swarm) => swarm.id === swarmId)?.agents ?? []) {
      if (!ids.includes(member.agentId)) ids.push(member.agentId);
    }
  }
  return ids;
}
