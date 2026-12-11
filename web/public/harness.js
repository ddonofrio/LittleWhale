// A harness's saved shape, shared by the server and the browser. A harness runs one or more swarms (swarm.js) with
// a value for every option of Little Whale Harness, the engine: `options` holds them by feature and option, and
// `agentOptions` an agent's own values of the options that may differ per agent. A harness holds values, not a
// preset; the options themselves are the engine's (harness-options.js). See web/README.md, "Harnesses".
//
//   { name, swarmIds: [...], options: { "<feature id>": { "<option id>": value } },
//     agentOptions: { "<agent id>": { "<feature id>": { "<option id>": value } } },
//     services: { "<service id>": { providerId, modelId, dimensions? } },
//     mcpServers: [{ name, title, transport: "stdio" | "http", command, args, cwd, url, enabled, agentIds }] }
//
// `services` names the models for jobs that are not chat (embeddings, images, …); `mcpServers` the MCP servers whose
// tools the agents listed in `agentIds` (all of the harness's agents when null) are given. A server's secrets are
// kept apart from the harness, in mcp-secrets.json, as providers' keys are.

export const LIMITS = { name: 80, swarms: 16, mcpServers: 32, mcpName: 32, mcpTitle: 80, mcpText: 2048, mcpArgs: 64, model: 300 };
/** The services a harness may name a model for, as the engine knows them (engine.services()). */
export const SERVICE_IDS = ["embeddings", "image", "video", "speech", "transcription"];
/** An MCP server's name: its tools are `mcp__<name>__<tool>`. */
export const MCP_NAME = /^[A-Za-z0-9_-]{1,32}$/;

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
  const { name = "", swarmIds = [], options = {}, agentOptions = {}, services = {}, mcpServers = [] } = value;
  if (typeof name !== "string" || name.length > LIMITS.name) return null;
  if (!Array.isArray(swarmIds) || swarmIds.length > LIMITS.swarms) return null;
  if (!swarmIds.every((id) => typeof id === "string" && UUID.test(id))) return null;
  if (!isOptionMap(options) || !isObject(agentOptions)) return null;
  const own = {};
  for (const [agentId, values] of Object.entries(agentOptions)) {
    if (!UUID.test(agentId) || !isOptionMap(values)) return null;
    if (!known.agentIds || known.agentIds.has(agentId)) own[agentId] = structuredClone(values);
  }
  const keptServices = normalizeServices(services);
  const keptServers = normalizeMcpServers(mcpServers, known);
  if (!keptServices || !keptServers) return null;
  return {
    name: name.trim() || "New Harness",
    swarmIds: [...new Set(swarmIds)].filter((id) => !known.swarmIds || known.swarmIds.has(id)),
    options: structuredClone(options),
    agentOptions: own,
    services: keptServices,
    mcpServers: keptServers,
  };
}

/** A harness's services, each a provider and a model; null when malformed. An empty model leaves the service out. */
export function normalizeServices(value) {
  if (!isObject(value)) return null;
  const kept = {};
  for (const [id, service] of Object.entries(value)) {
    if (!SERVICE_IDS.includes(id) || !isObject(service)) return null;
    const { providerId, modelId, dimensions } = service;
    if (typeof providerId !== "string" || !UUID.test(providerId) || typeof modelId !== "string" || modelId.length > LIMITS.model) return null;
    if (dimensions !== undefined && dimensions !== null && !(Number.isInteger(dimensions) && dimensions > 0 && dimensions <= 65536)) return null;
    if (!modelId.trim()) continue;
    kept[id] = { providerId, modelId: modelId.trim(), ...(Number.isInteger(dimensions) && id === "embeddings" ? { dimensions } : {}) };
  }
  return kept;
}

const isText = (value, max) => typeof value === "string" && value.length <= max;

/**
 * A harness's MCP servers, checked and completed; null when malformed. A name appears once. With `known.agentIds`,
 * agents that no longer exist leave a server's `agentIds`.
 */
export function normalizeMcpServers(value, known = {}) {
  if (!Array.isArray(value) || value.length > LIMITS.mcpServers) return null;
  const names = new Set();
  const kept = [];
  for (const server of value) {
    if (!isObject(server)) return null;
    const { name, title = "", transport, command = "", args = [], cwd = "", url = "", enabled = true, agentIds = null } = server;
    if (typeof name !== "string" || !MCP_NAME.test(name) || names.has(name)) return null;
    if (transport !== "stdio" && transport !== "http") return null;
    if (!isText(title, LIMITS.mcpTitle) || !isText(command, LIMITS.mcpText) || !isText(cwd, LIMITS.mcpText) || !isText(url, LIMITS.mcpText)) return null;
    if (!Array.isArray(args) || args.length > LIMITS.mcpArgs || !args.every((arg) => isText(arg, LIMITS.mcpText))) return null;
    if (typeof enabled !== "boolean") return null;
    if (agentIds !== null && !(Array.isArray(agentIds) && agentIds.every((id) => typeof id === "string" && UUID.test(id)))) return null;
    names.add(name);
    kept.push({
      name,
      title: title.trim(),
      transport,
      command: transport === "stdio" ? command.trim() : "",
      args: transport === "stdio" ? [...args] : [],
      cwd: transport === "stdio" ? cwd.trim() : "",
      url: transport === "http" ? url.trim() : "",
      enabled,
      agentIds: agentIds === null ? null : [...new Set(agentIds)].filter((id) => !known.agentIds || known.agentIds.has(id)),
    });
  }
  return kept;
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
