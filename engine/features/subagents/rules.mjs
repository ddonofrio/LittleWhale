// The subagents rules, as plain functions: whether a swarm lets an agent launch another now (enabled, launchable,
// depth, in all, at the same time), which model a launched agent runs, how the launch tool lists the agents it can
// launch, and how a finished launch is reported to the model. plugin.mjs applies them; nothing here starts an
// agent. The refusals are LittleWhale's (web/swarm-harness.mjs `admitLaunch`); the result wrapping and the resume
// hint are Kilo Code's (packages/opencode/src/tool/task.ts `renderOutput`, kilocode/task-resume.ts `resumeHint`,
// commit 7c44bcc, MIT); the agent list is Kilo's (tool/registry.ts `describeTask`).

/** The values of the `childContext` option. */
export const CHILD_CONTEXTS = ["fresh", "fork", "model-chooses"];

/** The values of the `subagentResult` option. */
export const RESULT_DELIVERIES = ["foreground", "background", "model-chooses"];

/** The values of the `childModelChoice` option. */
export const MODEL_CHOICES = ["agent", "caller-may-pick"];

/** The values of the `parallelScope` option. */
export const PARALLEL_SCOPES = ["swarm", "tree"];

/** How many close matches an unknown model name is answered with. */
export const CLOSEST_COUNT = 3;

const count = (n) => `${n} subagent${n === 1 ? "" : "s"}`;

/** Refusals of a launch, each sent to the model as the tool's error. From web/swarm-harness.mjs. */
export const REFUSAL = {
  SUBAGENTS_DISABLED: () => "This swarm does not let agents launch subagents.",
  AGENT_NOT_LAUNCHABLE: () => "This swarm does not let that agent be launched as a subagent.",
  SERIAL_LIMIT: (serial) => `This swarm has launched its ${count(serial)}; it launches no more. Finish the work with the agents that exist.`,
  PARALLEL_LIMIT: (parallel) => `This swarm runs ${count(parallel)} at a time. Wait for one to finish, or stop one you launched.`,
};

/**
 * Sent when a launch would go deeper than `maxDepth`. Worded as DeepSeek Harness's delegation-depth context
 * (packages/subagent/tool-subagent/src/index.ts).
 * @param {number} depth  the caller's depth
 * @param {number} maxDepth
 * @returns {string}
 */
export function depthText(depth, maxDepth) {
  return `Delegation depth for \`subagent\`: current ${depth}, maximum ${maxDepth}, remaining levels 0. Do not call \`subagent\` at this depth; carry out the work directly.`;
}

/**
 * Sent when the launched agent has no model and the harness names no subagent model.
 * @param {string} agentName
 * @returns {string}
 */
export function noModelText(agentName) {
  return `${agentName} has no model, so it cannot be launched. Launch another agent, or do the work yourself.`;
}

/**
 * Sent when `task_id` names no subagent the caller launched.
 * @param {string} taskId
 * @returns {string}
 */
export function unknownTaskText(taskId) {
  return `No subagent you launched is named ${taskId}. Call list_agents for the names, or omit task_id to launch a new one.`;
}

/**
 * Sent when a launch (a call without task_id) names no agent and the caller may launch more than one. It names the
 * agents as the launch tool's description lists them and, where subagents may be continued, what a continuation
 * needs, since a call without agent is often one.
 * @param {string[]} codes  the agents the caller may launch, in the swarm's order
 * @param {boolean} resumable  whether the harness lets a subagent be continued
 * @returns {string}
 */
export function agentNeededText(codes, resumable) {
  const launch = `A launch needs the agent: one of ${codes.join(", ")}.`;
  return resumable ? `${launch} To continue a subagent you launched, give its name as task_id with the prompt; nothing else is needed.` : launch;
}

/** How long a label taken from a prompt may be, in characters, before it is cut at a word: a line of a list, not a paragraph. */
export const LABEL_LENGTH = 60;

/**
 * The label of a launch that gives no description: the prompt's first line with text, its spaces collapsed, cut at
 * a word to LABEL_LENGTH with an ellipsis when longer. The label is only shown, as list_agents shows it: `task: <label>`.
 * @param {string} prompt
 * @returns {string}
 */
export function labelOf(prompt) {
  const line = String(prompt ?? "")
    .split("\n")
    .map((text) => text.replace(/\s+/g, " ").trim())
    .find(Boolean) ?? "";
  if (line.length <= LABEL_LENGTH) return line;
  const cut = line.slice(0, LABEL_LENGTH);
  const space = line[LABEL_LENGTH] === " " ? LABEL_LENGTH : cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

/**
 * Sent when the caller asks for a model no launchable agent offers, with the closest names.
 * @param {string} model
 * @param {string[]} closest
 * @returns {string}
 */
export function unknownModelText(model, closest) {
  return `${model} is not a model you can choose.${closest.length ? ` The closest are: ${closest.join(", ")}.` : ""} Call list_subagent_models for the list.`;
}

/**
 * Whether the caller's swarm lets it launch an agent now. The checks run in this order: the swarm allows
 * subagents, the agent is launchable (in the swarm's list, and not of mode primary), the depth, the swarm's launches
 * in all, then the subagents running at the same time.
 * @param {{ subagents: { enabled: boolean, agentIds: string[], serial: number } }} swarm
 * @param {{ agentId: string, mode: string, depth: number, maxDepth: number, launched: number, running: number, parallel: number }} run
 *   the caller's depth; launches the swarm made so far; subagents running in the limit's scope; that limit
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
export function admitLaunch(swarm, { agentId, mode, depth, maxDepth, launched, running, parallel }) {
  const { enabled, agentIds, serial } = swarm.subagents;
  if (!enabled) return { ok: false, code: "SUBAGENTS_DISABLED", message: REFUSAL.SUBAGENTS_DISABLED() };
  if (!agentIds.includes(agentId) || mode === "primary") return { ok: false, code: "AGENT_NOT_LAUNCHABLE", message: REFUSAL.AGENT_NOT_LAUNCHABLE() };
  if (depth >= maxDepth) return { ok: false, code: "DEPTH_EXCEEDED", message: depthText(depth, maxDepth) };
  if (launched >= serial) return { ok: false, code: "SERIAL_LIMIT", message: REFUSAL.SERIAL_LIMIT(serial) };
  if (running >= parallel) return { ok: false, code: "PARALLEL_LIMIT", message: REFUSAL.PARALLEL_LIMIT(parallel) };
  return { ok: true };
}

/**
 * The agents an agent of a swarm may launch, in the swarm's order: the swarm's launchable agents whose mode is not
 * primary. Empty while the swarm does not allow subagents.
 * @param {{ subagents: { enabled: boolean, agentIds: string[] } }} swarm
 * @param {Record<string, { code: string, description: string, mode: string }>} agents
 * @returns {{ agentId: string, code: string, description: string }[]}
 */
export function launchableOf(swarm, agents) {
  if (!swarm.subagents.enabled) return [];
  return swarm.subagents.agentIds
    .filter((agentId) => agents[agentId] && agents[agentId].mode !== "primary")
    .map((agentId) => ({ agentId, code: agents[agentId].code, description: agents[agentId].description }));
}

/**
 * The launchable agents as the launch tool's description lists them, one per line, as Kilo's task tool does.
 * @param {{ code: string, description: string }[]} launchable
 * @returns {string}
 */
export function launchableText(launchable) {
  const lines = launchable.map((agent) => `- ${agent.code}: ${agent.description || "This subagent should only be called manually by the user."}`);
  return ["Available agent types and the tools they have access to:", ...lines].join("\n");
}

/**
 * The model a launched agent runs: the one the caller picked (when it may), else the agent's first model, else the
 * harness's subagent model, else none.
 * @param {{ picked?: { provider: string, model: string, effort?: string | null } | null, agentModels: { provider: string, model: string, effort: string | null }[], subagentModel?: { provider: string, model: string, effort?: string | null } | null }} input
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | null}
 */
export function childModel({ picked, agentModels, subagentModel }) {
  const chosen = picked ?? agentModels[0] ?? subagentModel ?? null;
  if (!chosen) return null;
  return { provider: chosen.provider, model: chosen.model, ...(chosen.effort ? { reasoningEffort: chosen.effort } : {}) };
}

/**
 * Edit distance between two strings, for finding close model names.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function distance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = row;
  }
  return previous[b.length];
}

/**
 * The names closest to one that matched none, closest first: names containing it, then by edit distance.
 * @param {string} wanted
 * @param {string[]} names
 * @param {number} [limit]
 * @returns {string[]}
 */
export function closestNames(wanted, names, limit = CLOSEST_COUNT) {
  const low = wanted.toLowerCase();
  return [...new Set(names)]
    .map((name) => ({ name, contains: name.toLowerCase().includes(low) || low.includes(name.toLowerCase()), cost: distance(low, name.toLowerCase()) }))
    .sort((a, b) => Number(b.contains) - Number(a.contains) || a.cost - b.cost || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((entry) => entry.name);
}

/**
 * Sent with a failed launch, so the model can continue it. Kilo Code's `resumeHint`, naming this engine's tool.
 * @param {string} taskId
 * @returns {string}
 */
export function resumeHint(taskId) {
  return [
    `This subagent session can be resumed: call the subagent tool again with task_id="${taskId}"`,
    "and a prompt describing how to continue or recover. Its prior context is preserved.",
  ].join(" ");
}

/**
 * A finished launch as the model reads it, wrapped as Kilo Code's task tool wraps it.
 * @param {{ taskId: string, state: "completed" | "error" | "running", text: string }} input
 * @returns {string}
 */
export function taskText({ taskId, state, text }) {
  const tag = state === "error" ? "task_error" : "task_result";
  const hint = resumeHint(taskId);
  const body = state === "error" && !text.includes(hint) ? `${text}\n${hint}` : text;
  return [`<task id="${taskId}" state="${state}">`, `<${tag}>`, body, `</${tag}>`, "</task>"].join("\n");
}

/**
 * Sent when a launch runs in the background. Kilo Code's `BACKGROUND_STARTED` (tool/task.ts).
 * @param {string} taskId
 * @returns {string}
 */
export function backgroundText(taskId) {
  return [
    `<task id="${taskId}" state="running">`,
    "The task is working in the background. You will be notified automatically when it finishes.",
    "DO NOT sleep, poll for progress, ask the task for status, or duplicate this task's work — avoid working with the same files or topics it is using.",
    "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
    "</task>",
  ].join("\n");
}

/**
 * How a launch ended, as the task's state: completed, or error for every other stop.
 * @param {string} stopReason  DeepSeek Harness's SubagentStopReason
 * @returns {"completed" | "error"}
 */
export function stateOf(stopReason) {
  return stopReason === "completed" ? "completed" : "error";
}

/**
 * The text of a stopped launch when its agent wrote none.
 * @param {string} stopReason
 * @returns {string}
 */
export function emptyResultText(stopReason) {
  return stopReason === "completed" ? "The subagent finished without writing an answer." : `The subagent stopped (${stopReason}) without writing an answer.`;
}

/**
 * Parse the `subagentModel` option: `<provider id>/<model id>`, or empty for none.
 * @param {string} value
 * @returns {{ providerId: string, modelId: string } | null}
 */
export function parseModelRef(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const at = value.indexOf("/");
  if (at <= 0 || at === value.length - 1) return null;
  return { providerId: value.slice(0, at).trim(), modelId: value.slice(at + 1).trim() };
}
