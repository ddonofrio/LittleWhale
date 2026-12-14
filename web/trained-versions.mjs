// A trained version applied when a run's harness node opens. For each agent of the node's swarms, the model it runs on
// is resolved as harnessDefinition resolves it (its own first model; else, for an agent only ever launched, the
// harness's subagent model; else the workflow's), and the training that applies to the workflow, the agent and that
// model's key (public/model-key.js) is looked up in the index of trainings that apply (training-store.mjs). Its
// version (training-version.mjs) is applied to copies of the items: the saved items are never changed, and with any
// other model nothing is found, so the agent runs as it is. A version that no longer validates is not applied, and a
// warn note says why. A version holds the trained agent's node whole (training-version.mjs): it applies to the trained
// agent and to each agent of its swarm it changes, adds or takes out, and leaves every other as saved. Several
// trainings in one node each bring only what their version changes of the place (its options, its swarm's launches and
// limits, its agents); a change another training applied first sets otherwise is refused. The effort and sampling a
// version gives its agents are set on the definition by `finish`, for those agents only; the version's tool texts,
// reminders, sanitizer rules and tool aliases are each agent's own options (`applyVersion`). A
// person's runs and a training's runs go through this one path (run-nodes.mjs), so what was measured is what runs.
// Every function here is pure but `trainingsThatApply` and `toolLibrary`, which read the home and the repository.
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { SOURCE_ROOT } from "./builtins.mjs";
import { workflowModelUse } from "./harness-definition.mjs";
import { optionProblems, toAgentFields } from "./item-checks.mjs";
import { modelKey } from "./public/model-key.js";
import { allTools } from "./tool-library.mjs";
import { indexKey, listTrainings, trainingDir, trainingIndex } from "./training-store.mjs";
import { agentChanges, applyVersion, checkApplied, checkVersion, readVersion } from "./training-version.mjs";

/**
 * The model an agent runs on in a harness, or null: its own first model; else, for an agent that never starts on
 * launch, the harness's "Model for agents without one" (`subagents.subagentModel`, `<provider id>/<model id>`); else
 * the workflow's model. The vendor and name a model lacks come from its provider's listing.
 * @param {object} agent
 * @param {{ harness: object, swarms: object[], agents: object[], workflowModel?: object | null, listings?: Record<string, object[]> }} place
 * @returns {{ providerId: string, modelId: string, name: string, vendor: string, providerName: string, effort: string | null } | null}
 */
export function runsOn(agent, { harness, swarms, agents, workflowModel = null, listings = {} }) {
  const resolved = (model) => {
    const listed = (listings[model.providerId] ?? []).find((item) => item.id === model.modelId) ?? null;
    return { providerId: model.providerId, modelId: model.modelId, name: model.name || listed?.name || model.modelId, vendor: model.vendor || listed?.vendor || "", providerName: model.providerName ?? "", effort: model.effort ?? null };
  };
  if (agent.models.length) return resolved(agent.models[0]);
  if (workflowModel && workflowModelUse(harness, swarms, agents).agents.some((item) => item.id === agent.id)) return resolved(workflowModel);
  const served = subagentModelOf(harness);
  const starts = harness.swarmIds.some((id) => swarms.find((swarm) => swarm.id === id)?.agents.some((member) => member.agentId === agent.id && member.startOnLaunch === true));
  return served && !starts ? resolved(served) : null;
}

/** The harness's subagent model as `{providerId, modelId}`, or null when it names none. */
export function subagentModelOf(harness) {
  const value = harness.options?.subagents?.subagentModel;
  const at = typeof value === "string" ? value.indexOf("/") : -1;
  if (at <= 0 || at === value.length - 1) return null;
  return { providerId: value.slice(0, at).trim(), modelId: value.slice(at + 1).trim() };
}

/**
 * The place's items with the trainings that apply to them: for each agent of the node's swarms, the training of
 * `(workflowId, agent, the key of the model it runs on)` in `trainings`, its version applied to copies of the items.
 * The trained agent's copy names the model it runs on, so the agents a version adds run on it too. A version brings only what it
 * changes of the place as given: the place options whose values differ from the harness's, the launches it adds or
 * drops, and the swarm's limits it sets otherwise; what other trainings of the node applied before it stays. A
 * version whose entry has problems, that `checkVersion` refuses, that sets otherwise what a training applied before it
 * set, or whose items the server's validators refuse is not applied: it is in `refused` with its sentences, and a
 * note at the `warn` level says in short why. Each one applied is in `applied`, with a note at the `info` level.
 * Without a training that applies, the items come back as given.
 * @param {object} input
 * @param {string} input.workflowId
 * @param {object} input.harness  the node's harness
 * @param {object[]} input.swarms  every saved swarm
 * @param {object[]} input.agents  every saved agent
 * @param {Map<string, string>} input.toolIds  tool library path → id, as harnessDefinition takes it
 * @param {object | null} [input.workflowModel]
 * @param {Record<string, object[]>} [input.listings]  provider id → its model listing
 * @param {Map<string, { training: { id: string, name: string }, version: object | null, problems?: string[] }>} input.trainings
 *   by `indexKey(workflowId, agentId, modelKey)`: the server's index of trainings that apply (`trainingsThatApply`);
 *   for a training's run, that index with the candidate laid over its own key, so the candidate is measured with the
 *   other trainings a later run of the node applies
 * @param {Map<string, string>} input.library  the tool library, path → id (`toolLibrary`)
 * @param {{ check: (definition: object) => { problems: object[] } }} input.engine  checks a version's options
 * @param {string[]} [input.clientTools]  the names of the tools the client offers the run, such as a board's: a tool
 *   alias of a version may call one
 * @param {Map<string, string | null>} [input.prompts]  the prompt library's texts the agents use: an agent whose folder
 *   holds what it has runs as saved
 * @returns {{ harness: object, swarms: object[], agents: object[], toolIds: Map<string, string>,
 *   finish: (definition: object) => object, notes: { level: string, text: string }[],
 *   applied: { trainingId: string, agentId: string, modelKey: string }[],
 *   refused: { trainingId: string, agentId: string, modelKey: string, problems: string[] }[] }}
 */
export function applyTrainings({ workflowId, harness, swarms, agents, toolIds, workflowModel = null, listings = {}, trainings, library, engine, clientTools = [], prompts = new Map() }) {
  const notes = [];
  const applied = [];
  const refused = [];
  /** Agent id → the model it runs on, with the effort and sampling the version gives it. */
  const tuned = new Map();
  /** What the versions applied so far set of the place, by `changesOf`'s key → its value and who set it. */
  const set = new Map();
  let items = { harness, swarms, agents };
  const toolPaths = new Set(library.keys());
  const checks = { agentFields: (value) => toAgentFields(value), optionProblems: (fields) => optionProblems(engine, fields) };
  const members = membersOf(harness, swarms, agents);
  for (const agent of members) {
    const model = runsOn(agent, { harness, swarms, agents, workflowModel, listings });
    if (!model) continue;
    const key = modelKey(model.vendor, model.modelId);
    const found = trainings.get(indexKey(workflowId, agent.id, key));
    if (!found) continue;
    const refuse = (problems) => {
      refused.push({ trainingId: found.training.id, agentId: agent.id, modelKey: key, problems });
      notes.push({ level: "warn", text: refusalNote(agent.name, found.training.name, model.name, problems) });
    };
    if (found.problems?.length || !found.version) {
      refuse(found.problems?.length ? found.problems : ["Its version could not be read."]);
      continue;
    }
    const swarm = harness.swarmIds.map((id) => swarms.find((item) => item.id === id)).find((item) => item?.agents.some((member) => member.agentId === agent.id));
    const versionProblems = checkVersion(found.version, { toolPaths, swarm, agents, toolIds: library, clientTools });
    if (versionProblems.length) {
      refuse(versionProblems);
      continue;
    }
    const given = { harness, swarms, agents };
    const moved = agentChanges(found.version, { agentId: agent.id, ...given, prompts, trainingId: found.training.id });
    const changes = changesOf(found.version, { harness, swarm, moved });
    const clashes = changes.flatMap((change) => {
      const before = set.get(change.key);
      if (!before || isDeepStrictEqual(before.value, change.value)) return [];
      if (change.key.startsWith("agent ")) return [`version/${change.file}: ${change.says}, which the training "${before.training}" of ${before.agent}, applied first, changes otherwise.`];
      return [`version/${change.file}: ${change.says} to ${shown(change.value)}, which the training "${before.training}" of ${before.agent}, applied first, sets to ${shown(before.value)}.`];
    });
    if (clashes.length) {
      refuse(clashes);
      continue;
    }
    const named = agent.models.length ? items.agents : items.agents.map((item) => (item.id === agent.id ? { ...item, models: [{ providerId: model.providerId, modelId: model.modelId, name: model.name, vendor: model.vendor, providerName: model.providerName, effort: model.effort }] } : item));
    const version = rebased(found.version, { given: swarm, current: items.swarms.find((item) => item.id === swarm.id), changes, ids: moved.ids });
    const next = applyVersion({ ...items, agents: named }, agent.id, version, { trainingId: found.training.id, given, prompts });
    const itemProblems = checkApplied(next, agent.id, checks);
    if (itemProblems.length) {
      refuse(itemProblems);
      continue;
    }
    for (const change of changes) set.set(change.key, { value: change.value, training: found.training.name, agent: agent.name });
    items = { harness: next.harness, swarms: next.swarms, agents: next.agents };
    for (const [id, own] of Object.entries(next.models)) tuned.set(id, { providerId: model.providerId, modelId: model.modelId, ...own });
    applied.push({ trainingId: found.training.id, agentId: agent.id, modelKey: key });
    notes.push({ level: "info", text: `${agent.name} runs as trained for ${model.name} (training "${found.training.name}").` });
  }
  if (!applied.length) return { harness, swarms, agents, toolIds, finish: (definition) => definition, notes, applied, refused };
  const ids = new Map(toolIds);
  for (const agent of items.agents) for (const path of agent.tools) if (!ids.has(path) && library.has(path)) ids.set(path, library.get(path));
  return { ...items, toolIds: ids, finish: (definition) => finish(definition, tuned), notes, applied, refused };
}

/**
 * The note a run shows for a training that does not apply: the agent runs as it is, and each problem's first clause,
 * what is wrong and where, without what the adjuster is told to do about it.
 * @param {string} agentName
 * @param {string} trainingName
 * @param {string} modelName
 * @param {string[]} problems
 * @param {string} [lead]  a sentence's start before the problems
 */
export function refusalNote(agentName, trainingName, modelName, problems, lead = "") {
  const first = (problem) => {
    const end = problem.search(/; |\.\s+(?=[A-Z])/);
    return end < 0 ? problem : `${problem.slice(0, end)}.`;
  };
  return `${agentName} runs as it is: its training "${trainingName}" for ${modelName} does not apply. ${lead}${problems.map(first).join(" ")}`;
}

/** A value as a sentence shows it. */
const shown = (value) => (typeof value === "string" ? `"${value}"` : JSON.stringify(value));

/** The agent ids a swarm lets its agents launch. */
const launchable = (swarm) => (swarm.subagents?.enabled ? swarm.subagents.agentIds : []);

/**
 * What a version changes of the place as given: each place option whose value differs from the harness's, and the
 * swarm's `parallel` and `serial` when they differ from the swarm's; each with the key two versions are compared by.
 */
function changesOf(version, { harness, swarm, moved }) {
  const changes = [];
  const folderOf = new Map([...moved.ids].map(([slug, id]) => [id, slug]));
  for (const id of moved.changed) changes.push({ key: `agent ${id}`, value: version.agents[folderOf.get(id)], file: `agents/${folderOf.get(id)}/`, says: "changes this agent" });
  for (const id of moved.removed) changes.push({ key: `agent ${id}`, value: null, file: "agents/", says: `takes the agent ${id} out` });
  for (const [feature, options] of Object.entries(version.options ?? {})) {
    for (const [option, value] of Object.entries(options ?? {})) {
      if (!isDeepStrictEqual(value, harness.options?.[feature]?.[option])) changes.push({ key: `place ${feature}.${option}`, feature, option, value, file: "options.json", says: `place sets ${feature}.${option}` });
    }
  }
  for (const field of ["parallel", "serial"]) {
    if (version.swarm[field] !== swarm.subagents?.[field]) changes.push({ key: `swarm ${swarm.id} ${field}`, field, value: version.swarm[field], file: "swarm.json", says: `sets ${field}` });
  }
  return changes;
}

/**
 * The version as it applies over what the trainings before it applied: its place options only where it changes them,
 * its launches, as agent ids, added to and dropped from the swarm's current ones, and the swarm's current limits where
 * it keeps the place's. With nothing applied before it, it applies as it is.
 */
function rebased(version, { given, current, changes, ids }) {
  const place = {};
  for (const { feature, option, value } of changes.filter((change) => change.feature)) (place[feature] ??= {})[option] = value;
  const before = launchable(given);
  const now = launchable(current);
  const own = version.swarm.launches.map((slug) => ids.get(slug) ?? slug);
  const launches = [...own.filter((id) => now.includes(id) || !before.includes(id)), ...now.filter((id) => !before.includes(id) && !own.includes(id))];
  const limit = (field) => (changes.some((change) => change.field === field) ? version.swarm[field] : current.subagents?.[field] ?? version.swarm[field]);
  return { ...version, options: place, swarm: { ...version.swarm, launches, parallel: limit("parallel"), serial: limit("serial") } };
}

/**
 * The definition with each trained agent's model, the one it runs on, given the version's reasoning effort (none
 * when the version's is null: the model's own default) and its sampling over the model's.
 */
function finish(definition, tuned) {
  return {
    ...definition,
    agents: definition.agents.map((agent) => {
      const own = tuned.get(agent.id);
      if (!own) return agent;
      return {
        ...agent,
        models: agent.models.map((model) => {
          if (model.providerId !== own.providerId || model.modelId !== own.modelId) return model;
          const { effort: _, ...rest } = model;
          return { ...rest, ...(own.effort ? { effort: own.effort } : {}), sampling: { ...model.sampling, ...own.sampling } };
        }),
      };
    }),
  };
}

/** The agents of a harness's swarms, each once, in the order the swarms list them. */
function membersOf(harness, swarms, agents) {
  const members = [];
  for (const id of harness.swarmIds) {
    for (const member of swarms.find((swarm) => swarm.id === id)?.agents ?? []) {
      const agent = agents.find((item) => item.id === member.agentId);
      if (agent && !members.includes(agent)) members.push(agent);
    }
  }
  return members;
}

/**
 * The index of trainings that apply, each with its kept version (`versions/<summary.best>/`) read from its directory:
 * a Map by `indexKey`, as `applyTrainings` takes it. `items` are the saved `{workflows, harnesses, swarms, agents,
 * prompts}` the node opens on, read at the same time, so a training whose place changed since Train is not in it
 * (`trainingIndex`). A version that does not read is an entry with its sentences in `problems`.
 * @param {string} home
 * @param {object} items
 * @param {{ root?: string }} [options]  where the predefined trainings are
 */
export async function trainingsThatApply(home, items, { root = SOURCE_ROOT } = {}) {
  const found = new Map();
  for (const [key, training] of trainingIndex(await listTrainings(home, root), items)) {
    const best = training.summary?.best;
    const folder = join(trainingDir(home, training.id), "versions", String(best));
    const read = await readVersion(folder).catch((error) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return { version: null, problems: [`The kept version of this training, versions/${best}/, is missing.`] };
      throw error;
    });
    found.set(key, { training, version: read.problems.length ? null : read.version, problems: read.problems });
  }
  return found;
}

/** The tool library: every tool's path and id. */
export async function toolLibrary() {
  return new Map((await allTools()).map((tool) => [tool.path, tool.id]));
}
