// Checks a harness definition against the features and tool families, reports every problem at once, and returns
// the definition completed: defaults filled, options taken from its preset, repeated swarm agents and launchable
// agents kept once. It also names the lead agent. It never throws on bad input. It does not check the declarations
// of features and families (options.mjs) and does not compile anything (compile/).

import { checkAgentMcpServers, checkMcpServers } from "./mcp-servers.mjs";
import { allowedText, validValue } from "./options.mjs";
import { checkServices } from "./services.mjs";
import { DEFAULT_PRESET, PRESETS, presetValues } from "./presets.mjs";

/** @typedef {import("./types.mjs").Definition} Definition */
/** @typedef {import("./types.mjs").Feature} Feature */
/** @typedef {import("./types.mjs").ToolFamily} ToolFamily */
/** @typedef {import("./types.mjs").Problem} Problem */

/** The fields of a definition, in the order the completed definition holds them. */
const FIELDS = ["version", "name", "preset", "providers", "agents", "swarms", "options", "agentOptions", "mcpServers", "services"];
const PROVIDER_FIELDS = ["id", "kind", "api", "baseURL"];
const AGENT_FIELDS = ["id", "name", "description", "toolDescription", "models", "prompt", "tools", "mcpServers", "launches"];
const MODEL_FIELDS = ["providerId", "modelId", "effort", "efforts", "sampling", "name", "contextWindow", "maxOutput", "input", "price"];

/** The fields of a model's price, each US dollars per million tokens (the cost-accounting feature reads them). */
export const PRICE_FIELDS = ["input", "output", "cacheRead", "cacheWrite"];

/** The reasoning levels a model may offer, lowest first; `none` and `off` both mean not thinking. */
export const EFFORT_LEVELS = ["none", "off", "minimal", "low", "medium", "high", "xhigh", "max"];
const SWARM_FIELDS = ["id", "name", "agents", "switchModel", "switchEffort", "subagents", "messaging"];
const SWARM_AGENT_FIELDS = ["agentId", "startOnLaunch", "memory"];
const SUBAGENT_FIELDS = ["enabled", "agentIds", "parallel", "serial", "stopOthers"];

/** The protocols a provider may speak. */
export const PROVIDER_APIS = ["openai", "anthropic", "google", "azure", "other"];

/** What a model may read, from a provider's listing. */
export const MODEL_INPUTS = ["text", "image"];

/** The id of a provider, an agent, or a swarm: a UUID, or a short name. */
const ENTITY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ENTITY_ID_TEXT = "must start with a letter or digit and hold only letters, digits, dots, hyphens, or underscores, at most 128 characters";

/**
 * Limits on a definition's names and counts. The name length and the swarm count are web/public/harness.js's
 * `LIMITS`; the swarm's own are web/public/swarm.js's, so every harness the Web interface saves is expressible.
 */
export const LIMITS = { name: 80, swarms: 16, swarmAgents: 32, parallel: { min: 1, max: 16, default: 1 }, serial: { min: 1, max: 100, unlimited: true, default: 4 } };

/** The names given to a harness and a swarm whose name is empty, as the Web interface gives them. */
const DEFAULT_NAMES = { harness: "New Harness", swarm: "New Swarm" };

/**
 * A swarm's memories and the access an agent may have to each, as web/public/swarm.js's `MEMORY_TYPES` lists them.
 * An agent has the last, the most, of each until its swarm says otherwise.
 */
export const MEMORY_TYPES = [
  { id: "fullContext", access: ["none", "read", "write", "readwrite"] },
  { id: "compactedContext", access: ["none", "read", "write", "readwrite"] },
  { id: "dialogue", access: ["none", "read"] },
  { id: "episodic", access: ["none", "read", "write", "readwrite"] },
  { id: "plans", access: ["none", "read", "write", "readwrite"] },
];

/** Each sampling field: whether a value fits, and what fits in words. */
const SAMPLING = {
  temperature: number(0, 2),
  topP: number(0, 1),
  topK: integerFrom(0),
  minP: number(0, 1),
  presencePenalty: number(-2, 2),
  frequencyPenalty: number(-2, 2),
  repetitionPenalty: { fits: (value) => isFiniteNumber(value) && value > 0, text: "a number above 0" },
  maxTokens: integerFrom(1),
};

function number(min, max) {
  return { fits: (value) => isFiniteNumber(value) && value >= min && value <= max, text: `a number from ${min} to ${max}` };
}
function integerFrom(min) {
  return { fits: (value) => Number.isInteger(value) && value >= min, text: `an integer of ${min} or more` };
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const shown = (value) => (value === undefined ? "missing" : JSON.stringify(value));
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** A path one step further: `a.b`, `a["b-c"]`, or `a[0]`. */
function at(path, key) {
  if (typeof key === "number") return `${path}[${key}]`;
  if (!IDENTIFIER.test(key)) return `${path}[${JSON.stringify(key)}]`;
  return path ? `${path}.${key}` : key;
}

/**
 * Check a definition and complete it.
 * @param {unknown} value  the definition as a client gives it
 * @param {{ features?: Feature[], families?: ToolFamily[] }} [registries]  what the definition is checked against; none by default
 * @returns {{ ok: boolean, problems: Problem[], definition: Definition | null }}  `definition` is null when there is any problem
 */
export function checkDefinition(value, { features = [], families = [] } = {}) {
  if (!isObject(value)) {
    return { ok: false, problems: [{ path: "", message: `A definition must be an object: { version: 1, ${FIELDS.slice(1).join(", ")} }.` }], definition: null };
  }
  const problems = [];
  const report = (path, message) => problems.push({ path, message });

  for (const key of Object.keys(value)) {
    if (!FIELDS.includes(key)) report(at("", key), `Unknown field ${shown(key)}. Remove it, or check its spelling: a definition holds ${FIELDS.join(", ")}.`);
  }
  if (value.version !== 1) report("version", `version must be 1; it is ${shown(value.version)}.`);
  const name = checkName(value.name, "name", DEFAULT_NAMES.harness, report, (length) => `name is ${length} characters long. Shorten it to ${LIMITS.name} at most.`, "name must be a string.");
  let preset = value.preset === undefined ? DEFAULT_PRESET : value.preset;
  if (!PRESETS.some((item) => item.id === preset)) {
    report("preset", `preset ${shown(preset)} is not a preset. Use one of ${PRESETS.map((item) => item.id).join(", ")}.`);
    preset = DEFAULT_PRESET;
  }

  const providers = checkProviders(value.providers, report);
  const providerIds = providers.map((provider) => provider.id);
  const toolIds = new Set(families.flatMap((family) => family.tools.map((tool) => tool.id)));
  // MCP servers are completed only when the definition gives them (definition/mcp-servers.mjs).
  const mcpServers = checkMcpServers(value.mcpServers, report);
  const agents = checkAgents(value.agents, { providerIds, toolIds, serverNames: mcpServers.map((server) => server.name) }, report);
  const agentIds = agents.map((agent) => agent.id);
  const swarms = checkSwarms(value.swarms, agentIds, report);
  const options = checkOptions(value.options, features, preset, report);
  const agentOptions = checkAgentOptions(value.agentOptions, features, agentIds, report);

  // Models that are not chat models, for the tools that need them (definition/services.mjs).
  const services = checkServices(value.services, providerIds, report);

  const definition = { version: 1, name, preset, providers, agents, swarms, options, agentOptions, ...(value.mcpServers !== undefined ? { mcpServers } : {}), ...(value.services !== undefined ? { services } : {}) };
  const structural = problems.some((problem) => /^(agents|swarms)\b/.test(problem.path));
  if (swarms.length && !structural && !leadOf(definition)) {
    report("swarms", "No agent can lead this harness: the lead is the first agent, in swarm order, that starts on launch and has a model. Give a model to an agent that starts on launch, or let an agent with a model start on launch.");
  }
  const ok = problems.length === 0;
  return { ok, problems, definition: ok ? definition : null };
}

/**
 * The agent the node's root runs: the first agent, in swarm order, that starts on launch and has a model.
 * @param {Pick<Definition, "agents" | "swarms">} definition  a checked definition
 * @returns {import("./types.mjs").Agent | null}
 */
export function leadOf(definition) {
  for (const swarm of definition.swarms) {
    for (const member of swarm.agents) {
      if (!member.startOnLaunch) continue;
      const agent = definition.agents.find((item) => item.id === member.agentId);
      if (agent?.models.length) return agent;
    }
  }
  return null;
}

/** A name trimmed, or `fallback` when empty; a problem when it is not a string or is too long. */
function checkName(value, path, fallback, report, tooLong, notString) {
  if (value === undefined) return fallback;
  if (typeof value !== "string") {
    report(path, notString);
    return fallback;
  }
  if (value.length > LIMITS.name) report(path, tooLong(value.length));
  return value.trim() || fallback;
}

function unknownFields(item, known, path, report, describe) {
  for (const key of Object.keys(item)) if (!known.includes(key)) report(at(path, key), describe(key));
}

/** An entity id: well formed and unique among `seen`. */
function checkId(id, path, noun, seen, report) {
  if (typeof id !== "string" || !ENTITY_ID.test(id)) {
    report(path, `${noun} id ${shown(id)} ${ENTITY_ID_TEXT}.`);
    return false;
  }
  if (seen.has(id)) {
    report(path, `${noun} id ${shown(id)} is used twice. Give each ${noun.toLowerCase()} its own id.`);
    return false;
  }
  seen.add(id);
  return true;
}

function checkList(value, path, describe, report) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    report(path, describe);
    return [];
  }
  return value;
}

function checkProviders(value, report) {
  const list = checkList(value, "providers", "providers must be an array of { id, kind, api, baseURL }.", report);
  const seen = new Set();
  const providers = [];
  list.forEach((provider, index) => {
    const path = at("providers", index);
    if (!isObject(provider)) return report(path, "A provider must be an object: { id, kind, api, baseURL }.");
    const known = checkId(provider.id, at(path, "id"), "Provider", seen, report);
    const name = shown(provider.id);
    if (typeof provider.kind !== "string" || !provider.kind.trim()) report(at(path, "kind"), `Provider ${name} has no kind. Say which kind of provider it is, such as "openrouter" or "ollama".`);
    if (!PROVIDER_APIS.includes(provider.api)) report(at(path, "api"), `Provider ${name} has api ${shown(provider.api)}. Use one of ${PROVIDER_APIS.join(", ")}.`);
    const baseURL = provider.baseURL === undefined ? "" : provider.baseURL;
    if (typeof baseURL !== "string" || (baseURL !== "" && !isHttpURL(baseURL))) {
      report(at(path, "baseURL"), `The baseURL of provider ${name} must be an http or https URL, or empty; it is ${shown(baseURL)}.`);
    }
    for (const key of Object.keys(provider)) {
      if (key === "apiKey") report(at(path, key), "A definition holds no API key. Remove apiKey and give the key to engine.open in secrets, under the provider's id.");
      else if (!PROVIDER_FIELDS.includes(key)) report(at(path, key), `Unknown provider field ${shown(key)}. Use ${PROVIDER_FIELDS.join(", ")}.`);
    }
    if (known) providers.push({ id: provider.id, kind: provider.kind, api: provider.api, baseURL });
  });
  return providers;
}

function isHttpURL(text) {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function checkAgents(value, { providerIds, toolIds, serverNames = [] }, report) {
  const list = checkList(value, "agents", "agents must be an array of { id, name, description, toolDescription, models, prompt, tools }.", report);
  const seen = new Set();
  const agents = [];
  list.forEach((agent, index) => {
    const path = at("agents", index);
    if (!isObject(agent)) return report(path, "An agent must be an object: { id, name, description, toolDescription, models, prompt, tools }.");
    const known = checkId(agent.id, at(path, "id"), "Agent", seen, report);
    const name = shown(agent.id);
    if (typeof agent.name !== "string" || !agent.name.trim()) report(at(path, "name"), `Agent ${name} has no name. Give it a name of at most ${LIMITS.name} characters.`);
    else if (agent.name.length > LIMITS.name) report(at(path, "name"), `The name of agent ${name} is ${agent.name.length} characters long. Shorten it to ${LIMITS.name} at most.`);
    const texts = {};
    for (const field of ["description", "toolDescription"]) texts[field] = checkText(agent[field], at(path, field), `The ${field} of agent ${name} must be a string.`, report);
    const models = checkList(agent.models, at(path, "models"), `The models of agent ${name} must be an array of { providerId, modelId }.`, report)
      .map((model, at_) => checkModel(model, at(at(path, "models"), at_), `Model ${at_ + 1} of agent ${name}`, providerIds, report))
      .filter(Boolean);
    const prompt = checkText(agent.prompt, at(path, "prompt"), `The prompt of agent ${name} must be a string.`, report);
    const tools = [];
    checkList(agent.tools, at(path, "tools"), `The tools of agent ${name} must be an array of tool ids.`, report).forEach((tool, toolIndex) => {
      const where = at(at(path, "tools"), toolIndex);
      if (typeof tool !== "string") return report(where, `Tool ${toolIndex + 1} of agent ${name} must be a tool id, a string; it is ${shown(tool)}.`);
      if (!toolIds.has(tool)) return report(where, `No tool family lists the tool ${shown(tool)}. Remove it from agent ${name}, or use a tool the engine runs.`);
      if (tools.includes(tool)) return report(where, `Agent ${name} lists the tool ${shown(tool)} twice. List each tool once.`);
      tools.push(tool);
    });
    const servers = checkAgentMcpServers(agent.mcpServers, path, name, serverNames, report);
    const launches = checkLaunches(agent.launches, at(path, "launches"), name, list.map((item) => item?.id), report);
    unknownFields(agent, AGENT_FIELDS, path, report, (key) => `Unknown agent field ${shown(key)}. Use ${AGENT_FIELDS.join(", ")}.`);
    if (known) agents.push({ id: agent.id, name: typeof agent.name === "string" ? agent.name : "", ...texts, models, prompt, tools, ...(servers ? { mcpServers: servers } : {}), ...(launches ? { launches } : {}) });
  });
  return agents;
}

/** The agents an agent may launch, each one of the definition's, once; undefined when it names none, which is any. */
function checkLaunches(value, path, name, agentIds, report) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    report(path, `The launches of agent ${name} must be an array of agent ids. Leave it out to let it launch any agent its swarm lets be launched.`);
    return undefined;
  }
  value.forEach((id, index) => {
    if (typeof id !== "string" || !agentIds.includes(id)) report(at(path, index), `There is no agent ${shown(id)} for agent ${name} to launch. Name one of the definition's agents: ${agentIds.join(", ")}.`);
  });
  return [...new Set(value)];
}

function checkText(value, path, message, report) {
  if (value === undefined) return "";
  if (typeof value !== "string") {
    report(path, message);
    return "";
  }
  return value;
}

function checkModel(model, path, noun, providerIds, report) {
  if (!isObject(model)) {
    report(path, `${noun} must be an object: { providerId, modelId }.`);
    return null;
  }
  if (!providerIds.includes(model.providerId)) {
    report(at(path, "providerId"), `There is no provider ${shown(model.providerId)}. Name one of the definition's providers: ${providerIds.join(", ") || "none yet, so add one"}.`);
  }
  if (typeof model.modelId !== "string" || !model.modelId.trim()) report(at(path, "modelId"), `${noun} has no modelId. Give the model's id at its provider.`);
  const completed = { providerId: model.providerId, modelId: model.modelId };
  if (model.effort !== undefined) {
    if (typeof model.effort !== "string") report(at(path, "effort"), `The effort of ${lower(noun)} must be a string, such as "low" or "high".`);
    completed.effort = model.effort;
  }
  if (model.efforts !== undefined) {
    if (!Array.isArray(model.efforts) || !model.efforts.length) {
      report(at(path, "efforts"), `The efforts of ${lower(noun)} must be a non-empty array of the levels it offers, such as ["low", "high"].`);
    } else {
      const efforts = [];
      model.efforts.forEach((level, index) => {
        const where = at(at(path, "efforts"), index);
        if (!EFFORT_LEVELS.includes(level)) report(where, `Effort ${shown(level)} is not a reasoning level. Use ${EFFORT_LEVELS.join(", ")}.`);
        else if (efforts.includes(level)) report(where, `Effort ${shown(level)} is listed twice. List each level once.`);
        else efforts.push(level);
      });
      completed.efforts = efforts;
    }
  }
  if (model.sampling !== undefined) {
    if (!isObject(model.sampling)) {
      report(at(path, "sampling"), `The sampling of ${lower(noun)} must be an object, such as { temperature: 0.6 }.`);
    } else {
      for (const [key, value] of Object.entries(model.sampling)) {
        const where = at(at(path, "sampling"), key);
        if (!Object.hasOwn(SAMPLING, key)) report(where, `Unknown sampling field ${shown(key)}. Use ${Object.keys(SAMPLING).join(", ")}.`);
        else if (!SAMPLING[key].fits(value)) report(where, `${key} must be ${SAMPLING[key].text}; it is ${shown(value)}.`);
      }
      completed.sampling = { ...model.sampling };
    }
  }
  if (model.name !== undefined) {
    if (typeof model.name !== "string") report(at(path, "name"), `The name of ${lower(noun)} must be a string.`);
    completed.name = model.name;
  }
  for (const key of ["contextWindow", "maxOutput"]) {
    if (model[key] === undefined) continue;
    if (!Number.isInteger(model[key]) || model[key] < 1) report(at(path, key), `${key} must be an integer of 1 or more; it is ${shown(model[key])}.`);
    completed[key] = model[key];
  }
  if (model.input === undefined) {
    completed.input = ["text"];
  } else if (!Array.isArray(model.input)) {
    report(at(path, "input"), `The input of ${lower(noun)} must be an array of ${MODEL_INPUTS.map((item) => shown(item)).join(" and ")}.`);
  } else {
    const input = [];
    model.input.forEach((item, index) => {
      const where = at(at(path, "input"), index);
      if (!MODEL_INPUTS.includes(item)) report(where, `Input ${shown(item)} is not one a model reads. Use ${MODEL_INPUTS.join(", ")}.`);
      else if (input.includes(item)) report(where, `Input ${shown(item)} is listed twice. List each input once.`);
      else input.push(item);
    });
    completed.input = input;
  }
  if (model.price !== undefined) {
    if (!isObject(model.price)) {
      report(at(path, "price"), `The price of ${lower(noun)} must be an object of US dollars per million tokens, such as { input: 0.2, output: 0.8 }.`);
    } else {
      for (const [key, value] of Object.entries(model.price)) {
        const where = at(at(path, "price"), key);
        if (!PRICE_FIELDS.includes(key)) report(where, `Unknown price field ${shown(key)}. Use ${PRICE_FIELDS.join(", ")}.`);
        else if (typeof value !== "number" || !Number.isFinite(value) || value < 0) report(where, `${key} must be a number of 0 or more, US dollars per million tokens; it is ${shown(value)}.`);
      }
      completed.price = { ...model.price };
    }
  }
  unknownFields(model, MODEL_FIELDS, path, report, (key) => `Unknown model field ${shown(key)}. Use ${MODEL_FIELDS.join(", ")}.`);
  return completed;
}

const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

function checkSwarms(value, agentIds, report) {
  if (value !== undefined && !Array.isArray(value)) {
    report("swarms", "swarms must be an array of { id, name, agents, switchModel, switchEffort, subagents, messaging }.");
    return [];
  }
  const list = value ?? [];
  if (!list.length) report("swarms", "A definition needs at least one swarm. Add a swarm with the agents to run.");
  if (list.length > LIMITS.swarms) report("swarms", `A definition runs at most ${LIMITS.swarms} swarms; this one has ${list.length}.`);
  const seen = new Set();
  const swarms = [];
  list.forEach((swarm, index) => {
    const path = at("swarms", index);
    if (!isObject(swarm)) return report(path, "A swarm must be an object: { id, name, agents, switchModel, switchEffort, subagents, messaging }.");
    const known = checkId(swarm.id, at(path, "id"), "Swarm", seen, report);
    const label = shown(swarm.id);
    const name = checkName(swarm.name, at(path, "name"), DEFAULT_NAMES.swarm, report, (length) => `The name of swarm ${label} is ${length} characters long. Shorten it to ${LIMITS.name} at most.`, `The name of swarm ${label} must be a string.`);
    const members = checkSwarmAgents(swarm, path, agentIds, report);
    const subagents = checkSubagents(swarm.subagents, at(path, "subagents"), label, members, report);
    const flags = {};
    for (const flag of ["switchModel", "switchEffort", "messaging"]) {
      flags[flag] = swarm[flag] === undefined ? true : swarm[flag];
      if (typeof flags[flag] !== "boolean") report(at(path, flag), `${flag} of swarm ${label} must be true or false.`);
    }
    unknownFields(swarm, SWARM_FIELDS, path, report, (key) => `Unknown swarm field ${shown(key)}. Use ${SWARM_FIELDS.join(", ")}.`);
    if (known) swarms.push({ id: swarm.id, name, agents: members, switchModel: flags.switchModel, switchEffort: flags.switchEffort, subagents, messaging: flags.messaging });
  });
  return swarms;
}

/** A swarm's agents: each existing, each once (a repeat is dropped), and the first starting on launch when none does. */
function checkSwarmAgents(swarm, path, agentIds, report) {
  const where = at(path, "agents");
  const label = shown(swarm.id);
  if (!Array.isArray(swarm.agents)) {
    report(where, `The agents of swarm ${label} must be an array of { agentId, startOnLaunch, memory }.`);
    return [];
  }
  if (!swarm.agents.length) report(where, `Swarm ${label} has no agents. Add at least one.`);
  if (swarm.agents.length > LIMITS.swarmAgents) report(where, `Swarm ${label} has ${swarm.agents.length} agents. A swarm holds at most ${LIMITS.swarmAgents}.`);
  const members = [];
  swarm.agents.forEach((member, index) => {
    const memberPath = at(where, index);
    if (!isObject(member)) return report(memberPath, "A swarm agent must be an object: { agentId, startOnLaunch, memory }.");
    const exists = agentIds.includes(member.agentId);
    if (!exists) report(at(memberPath, "agentId"), `There is no agent ${shown(member.agentId)}. Name one of the definition's agents: ${agentIds.join(", ") || "none yet, so add one"}.`);
    if (member.startOnLaunch !== undefined && typeof member.startOnLaunch !== "boolean") report(at(memberPath, "startOnLaunch"), "startOnLaunch must be true or false.");
    const memory = checkMemory(member.memory, at(memberPath, "memory"), report);
    unknownFields(member, SWARM_AGENT_FIELDS, memberPath, report, (key) => `Unknown swarm agent field ${shown(key)}. Use ${SWARM_AGENT_FIELDS.join(", ")}.`);
    if (exists && !members.some((known) => known.agentId === member.agentId)) {
      members.push({ agentId: member.agentId, startOnLaunch: member.startOnLaunch === true, memory });
    }
  });
  if (members.length && !members.some((member) => member.startOnLaunch)) members[0].startOnLaunch = true;
  return members;
}

function checkMemory(value = {}, path, report) {
  const memory = Object.fromEntries(MEMORY_TYPES.map((type) => [type.id, type.access.at(-1)]));
  if (!isObject(value)) {
    report(path, `memory must be an object naming the access to each memory: ${MEMORY_TYPES.map((type) => type.id).join(", ")}.`);
    return memory;
  }
  for (const [key, access] of Object.entries(value)) {
    const type = MEMORY_TYPES.find((item) => item.id === key);
    if (!type) report(at(path, key), `Unknown memory ${shown(key)}. Use ${MEMORY_TYPES.map((item) => item.id).join(", ")}.`);
    else if (!type.access.includes(access)) report(at(path, key), `Access ${shown(access)} to ${key} is not offered. Use one of ${type.access.join(", ")}.`);
    else memory[key] = access;
  }
  return memory;
}

/** Subagents: limits in range, launchable agents of the swarm each once, the first when none is named. */
function checkSubagents(value = {}, path, label, members, report) {
  const subagents = { enabled: false, agentIds: [], parallel: LIMITS.parallel.default, serial: LIMITS.serial.default, stopOthers: false };
  if (!isObject(value)) {
    report(path, `The subagents of swarm ${label} must be an object: { ${SUBAGENT_FIELDS.join(", ")} }.`);
  } else {
    subagents.enabled = value.enabled === undefined ? false : value.enabled;
    if (typeof subagents.enabled !== "boolean") report(at(path, "enabled"), "enabled must be true or false.");
    const agentIds = value.agentIds === undefined ? [] : value.agentIds;
    if (!Array.isArray(agentIds)) {
      report(at(path, "agentIds"), "agentIds must be an array of the ids of the swarm's agents.");
    } else {
      agentIds.forEach((id, index) => {
        if (!members.some((member) => member.agentId === id)) {
          report(at(at(path, "agentIds"), index), `Agent ${shown(id)} is not in swarm ${label}, so it cannot be launched. Add it to the swarm, or remove it here.`);
        } else if (!subagents.agentIds.includes(id)) {
          subagents.agentIds.push(id);
        }
      });
    }
    for (const limit of ["parallel", "serial"]) {
      const { min, max, unlimited = false } = LIMITS[limit];
      subagents[limit] = value[limit] === undefined ? LIMITS[limit].default : value[limit];
      if (subagents[limit] === null && unlimited) continue;
      if (!Number.isInteger(subagents[limit]) || subagents[limit] < min || subagents[limit] > max) {
        report(at(path, limit), `${limit} must be an integer from ${min} to ${max}${unlimited ? ", or null for no limit" : ""}; it is ${shown(subagents[limit])}.`);
      }
    }
    subagents.stopOthers = value.stopOthers === undefined ? false : value.stopOthers;
    if (typeof subagents.stopOthers !== "boolean") report(at(path, "stopOthers"), "stopOthers must be true or false.");
    unknownFields(value, SUBAGENT_FIELDS, path, report, (key) => `Unknown subagents field ${shown(key)}. Use ${SUBAGENT_FIELDS.join(", ")}.`);
  }
  if (!subagents.agentIds.length && members.length) subagents.agentIds.push(members[0].agentId);
  return subagents;
}

function checkOptions(value = {}, features, preset, report) {
  const options = presetValues(features, preset);
  if (!isObject(value)) {
    report("options", "options must be an object: { <feature id>: { <option id>: value } }.");
    return options;
  }
  eachOption(value, "options", features, report, (feature, option, given) => {
    options[feature.id][option.id] = structuredClone(given);
  });
  return options;
}

function checkAgentOptions(value = {}, features, agentIds, report) {
  const agentOptions = {};
  if (!isObject(value)) {
    report("agentOptions", "agentOptions must be an object: { <agent id>: { <feature id>: { <option id>: value } } }.");
    return agentOptions;
  }
  for (const [agentId, values] of Object.entries(value)) {
    const path = at("agentOptions", agentId);
    if (!agentIds.includes(agentId)) {
      report(path, `There is no agent ${shown(agentId)}. Name one of the definition's agents: ${agentIds.join(", ") || "none yet, so add one"}.`);
      continue;
    }
    if (!isObject(values)) {
      report(path, `The options of agent ${shown(agentId)} must be an object: { <feature id>: { <option id>: value } }.`);
      continue;
    }
    const kept = {};
    eachOption(values, path, features, report, (feature, option, given) => {
      kept[feature.id] ??= {};
      kept[feature.id][option.id] = structuredClone(given);
    }, { perAgent: true });
    agentOptions[agentId] = kept;
  }
  return agentOptions;
}

/** Walk `{ feature: { option: value } }`, report what is unknown or invalid, and hand each valid value to `keep`. */
function eachOption(values, path, features, report, keep, { perAgent = false } = {}) {
  for (const [featureId, given] of Object.entries(values)) {
    const featurePath = at(path, featureId);
    const feature = features.find((item) => item.id === featureId);
    if (!feature) {
      report(featurePath, `There is no feature ${shown(featureId)}. Features: ${features.map((item) => item.id).join(", ") || "none"}.`);
      continue;
    }
    if (!isObject(given)) {
      report(featurePath, `The options of feature ${shown(featureId)} must be an object: { <option id>: value }.`);
      continue;
    }
    for (const [optionId, optionValue] of Object.entries(given)) {
      const optionPath = at(featurePath, optionId);
      const option = feature.options.find((item) => item.id === optionId);
      const name = `Option ${shown(optionId)} of feature ${shown(featureId)}`;
      if (!option) report(optionPath, `Feature ${shown(featureId)} has no option ${shown(optionId)}. Its options: ${feature.options.map((item) => item.id).join(", ") || "none"}.`);
      else if (perAgent && option.perAgent !== true) report(optionPath, `${name} is the same for every agent. Set it in options instead.`);
      else if (!validValue(option, optionValue)) report(optionPath, `${name} must be ${allowedText(option)}; it is ${shown(optionValue)}.`);
      else keep(feature, option, optionValue);
    }
  }
}
