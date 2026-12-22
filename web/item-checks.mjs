// The checks a saved item passes: an agent's fields, and a harness's option values as the engine takes them. The
// server saves and reads agents and harnesses by them (server.mjs), and a training checks the items a version makes
// with them (training-version.mjs, `checkApplied`), so that what a training would run is what the server would save.
import { promptKey } from "./public/agent.js";
import { SCALE as EFFORT_LEVELS } from "./public/reasoning-effort.js";
import { migrateToolPaths } from "./tool-consolidation.mjs";

const UUID = /^[a-f0-9-]{36}$/;

/**
 * Validate an agent's fields; null when they are not well formed. Models and tools that repeat are kept once.
 * `models[].name`, `vendor`, and `providerName` are labels kept for when the provider is offline; `models[].effort`
 * is the model's reasoning effort, a level or null for its own default. Tools the library no longer keeps move to
 * the tools that do their job now. `launches`, the ids of the agents it may launch, is kept only when given: null, or
 * left out, is any its swarm lets be launched. With `stored`, for an agent as saved, the changes stay in `toolChanges`.
 * @param {unknown} value
 * @param {{ stored?: boolean }} [options]
 */
export function toAgentFields(value, { stored = false } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { name = "", description = "", toolDescription = "", models = [], tools = [] } = value;
  // Agents saved with a single systemPrompt read as one with that prompt.
  const prompts = value.prompts ?? (value.systemPrompt ? [value.systemPrompt] : []);
  const text = (x, max) => typeof x === "string" && x.length <= max;
  if (!text(name, 80) || !text(description, 500) || !text(toolDescription, 1000)) return null;
  if (!Array.isArray(models) || models.length > 8 || !Array.isArray(tools) || tools.length > 300) return null;
  if (!Array.isArray(prompts) || prompts.length > 100) return null;
  const launches = value.launches ?? null;
  if (launches !== null && !(Array.isArray(launches) && launches.length <= 100 && launches.every((id) => typeof id === "string" && UUID.test(id)))) return null;
  const seenModels = new Set();
  const cleanModels = [];
  for (const model of models) {
    if (!model || !UUID.test(model.providerId) || !text(model.modelId, 400) || !model.modelId) return null;
    const effort = model.effort ?? null;
    if (effort !== null && !EFFORT_LEVELS.includes(effort)) return null;
    const label = (x, max) => (text(x, max) ? x : "");
    const key = `${model.providerId}\n${model.modelId}`;
    if (seenModels.has(key)) continue;
    seenModels.add(key);
    cleanModels.push({
      providerId: model.providerId,
      modelId: model.modelId,
      name: label(model.name, 200) || model.modelId,
      vendor: label(model.vendor, 80),
      providerName: label(model.providerName, 80),
      effort,
    });
  }
  // Library prompts, whole or one section, are kept once; texts of the agent's own are kept as written, blank ones dropped.
  const seenPrompts = new Set();
  const cleanPrompts = [];
  let ownText = 0;
  for (const prompt of prompts) {
    if (!prompt || typeof prompt !== "object") return null;
    if (text(prompt.path, 400) && prompt.path) {
      if (prompt.section !== undefined && (!text(prompt.section, 200) || !prompt.section.trim())) return null;
      const library = prompt.section === undefined ? { path: prompt.path } : { path: prompt.path, section: prompt.section.trim() };
      if (seenPrompts.has(promptKey(library))) continue;
      seenPrompts.add(promptKey(library));
      cleanPrompts.push(library);
    } else if (text(prompt.text, 200_000)) {
      ownText += prompt.text.length;
      if (ownText > 200_000) return null;
      if (prompt.text.trim()) cleanPrompts.push({ text: prompt.text });
    } else {
      return null;
    }
  }
  if (!tools.every((tool) => text(tool, 400) && tool)) return null;
  const migrated = migrateToolPaths([...new Set(tools)]);
  return {
    name: name.trim() || "New Agent",
    description: description.trim(),
    toolDescription: toolDescription.trim(),
    models: cleanModels,
    prompts: cleanPrompts,
    tools: migrated.tools,
    ...(launches ? { launches: [...new Set(launches)] } : {}),
    ...(stored && withToolChanges(value.toolChanges, migrated.changes)),
  };
}

/** `{toolChanges}` from the changes an agent was saved with and those just made; nothing when there are none. */
function withToolChanges(saved, made) {
  const kept = (Array.isArray(saved) ? saved : [])
    .filter((change) => change && typeof change.path === "string" && (change.decision === "merged" || change.decision === "left-out"))
    .slice(0, 300);
  const changes = [...kept, ...made.filter((change) => !kept.some((known) => known.path === change.path))];
  return changes.length ? { toolChanges: changes } : {};
}

/**
 * What the engine finds wrong with a harness's values: an unknown option, a value outside what it takes, or an
 * agent's own value of an option that is the same for every agent. Each problem is `{ path, message }`.
 * @param {{ check: (definition: object) => { problems: { path: string, message: string }[] } }} started  the engine
 * @param {{ options: object, agentOptions: object }} fields  the harness's values
 */
export function optionProblems(started, fields) {
  const agents = Object.keys(fields.agentOptions).map((id) => ({ id, name: "Agent" }));
  const { problems } = started.check({ version: 1, name: "Check", agents, swarms: [], options: fields.options, agentOptions: fields.agentOptions });
  return problems.filter((problem) => /^(options|agentOptions)\b/.test(problem.path));
}
