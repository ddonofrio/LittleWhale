// The subagents rules, as plain functions: whether a swarm lets an agent launch another now (enabled, launchable,
// depth, in all, at the same time), which model a launched agent runs, how the launch tool lists the agents it can
// launch, and how a finished launch is reported to the model. plugin.mjs applies them; nothing here starts an
// agent. The refusals are LittleWhale's (web/swarm-harness.mjs `admitLaunch`); the result wrapping and the resume
// hint are Kilo Code's (packages/opencode/src/tool/task.ts `renderOutput`, kilocode/task-resume.ts `resumeHint`,
// commit 7c44bcc, MIT); the agent list is Kilo's (tool/registry.ts `describeTask`).
import { launchIds } from "../agent-definition/rules.mjs";

/** The values of the `childContext` option. */
export const CHILD_CONTEXTS = ["fresh", "fork", "model-chooses"];

/** The values of the `subagentResult` option. */
export const RESULT_DELIVERIES = ["foreground", "background", "model-chooses"];

/** The values of the `childModelChoice` option. */
export const MODEL_CHOICES = ["agent", "caller-may-pick"];

/** The values of the `parallelScope` option. */
export const PARALLEL_SCOPES = ["swarm", "tree", "caller"];

/** How many close matches an unknown model name is answered with. */
export const CLOSEST_COUNT = 3;

const count = (n) => `${n} subagent${n === 1 ? "" : "s"}`;

/**
 * Refusals of a launch, each sent to the model as the tool's error. The first and the third are web/swarm-harness.mjs's.
 * AGENT_NOT_LAUNCHABLE names the agent wanted, by its code or as the call named it, and the codes of those the caller may launch.
 * WAITS_ON_ITSELF is sent when the swarm is full and every subagent holding a place is the caller or an agent that
 * itself waits (for the caller, or for a launch of its own), so the launch could never start.
 */
export const REFUSAL = {
  SUBAGENTS_DISABLED: () => "This swarm does not let agents launch subagents.",
  AGENT_NOT_LAUNCHABLE: (wanted, codes) => (codes.length ? `You cannot launch ${wanted}. You can launch: ${codes.join(", ")}.` : `You cannot launch ${wanted}, nor any other agent.`),
  SERIAL_LIMIT: (serial) => `This swarm has launched its ${count(serial)}; it launches no more. Finish the work with the agents that exist.`,
  WAITS_ON_ITSELF: (parallel) =>
    `This swarm runs ${count(parallel)} at a time, and ${parallel === 1 ? "its one place is" : "every place is"} held by you or by an agent that is itself waiting, so this subagent could not start now. Launch it again once a subagent you wait for has answered, or stop one you launched.`,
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
 * Whether the caller's swarm lets it launch an agent, and whether the launch starts now or waits its turn. The
 * refusals come first, in this order: the swarm allows subagents, the caller may launch the agent (one of
 * `launchableOf`), the depth, the swarm's launches in all, unless it sets no limit (a waiting launch counts
 * among them). A launch that passes them waits when the limit at the same time is reached or others already wait,
 * since waiting launches start in the order they were made; it is refused only when its wait could never end
 * (`stuck`, see `waitIsStuck`).
 * @param {{ subagents: { enabled: boolean, serial: number | null } }} swarm
 * @param {{ agentId: string, wanted?: string, launchable: { agentId: string, code: string }[], depth: number, maxDepth: number, launched: number, running: number, parallel: number, waiting?: number, stuck?: boolean }} run
 *   the agent wanted, and its code; the agents the caller may launch; the caller's depth; launches the swarm made so far; subagents running in the limit's scope; that limit;
 *   launches already waiting in that scope; whether every running subagent of that scope waits on a waiting launch
 * @returns {{ ok: true, wait: boolean } | { ok: false, code: string, message: string }}
 */
export function admitLaunch(swarm, { agentId, wanted = agentId, launchable, depth, maxDepth, launched, running, parallel, waiting = 0, stuck = false }) {
  const { enabled, serial } = swarm.subagents;
  if (!enabled) return { ok: false, code: "SUBAGENTS_DISABLED", message: REFUSAL.SUBAGENTS_DISABLED() };
  if (!launchable.some((entry) => entry.agentId === agentId)) return { ok: false, code: "AGENT_NOT_LAUNCHABLE", message: REFUSAL.AGENT_NOT_LAUNCHABLE(wanted, launchable.map((entry) => entry.code)) };
  if (depth >= maxDepth) return { ok: false, code: "DEPTH_EXCEEDED", message: depthText(depth, maxDepth) };
  if (serial !== null && launched >= serial) return { ok: false, code: "SERIAL_LIMIT", message: REFUSAL.SERIAL_LIMIT(serial) };
  return placeFor({ running, parallel, waiting, stuck });
}

/**
 * Whether a launch or a continuation starts now or waits its turn for a place: it waits when the limit at the same
 * time is reached or others already wait, since waiting launches start in the order they were made. It is refused
 * only when its wait could never end (`stuck`, see `waitIsStuck`).
 * @param {{ running: number, parallel: number, waiting?: number, stuck?: boolean }} scope
 *   subagents running in the limit's scope; that limit; launches already waiting there; whether a wait could never end
 * @returns {{ ok: true, wait: boolean } | { ok: false, code: string, message: string }}
 */
export function placeFor({ running, parallel, waiting = 0, stuck = false }) {
  const wait = running >= parallel || waiting > 0;
  if (wait && stuck) return { ok: false, code: "WAITS_ON_ITSELF", message: REFUSAL.WAITS_ON_ITSELF(parallel) };
  return { ok: true, wait };
}

/**
 * Whether a wait for a place could never end: every subagent holding a place is blocked, being the caller of a
 * launch that waits and returns its answer, or an ancestor of one (an ancestor is taken as waiting for its
 * descendant, as it does when it launched it in the foreground). A launch in the background blocks nobody, so its
 * caller is not named among `waitingCallers`.
 * @param {{ running: string[], waitingCallers: string[], parentOf: (session: string) => string | null | undefined }} input
 *   the sessions holding a place in the limit's scope; the callers of the launches that wait for their answer,
 *   the one being admitted included; the parent session of a session, or none for a root agent
 * @returns {boolean}
 */
export function waitIsStuck({ running, waitingCallers, parentOf }) {
  const blocked = new Set();
  for (const caller of waitingCallers) {
    for (let session = caller; session && !blocked.has(session); session = parentOf(session) ?? null) blocked.add(session);
  }
  return running.length > 0 && running.every((session) => blocked.has(session));
}

/**
 * The agents an agent of a swarm may launch, in the swarm's order: those its swarm and its own definition let it
 * launch (`launchIds`) whose mode is not primary. The launch tool lists them, and a launch is admitted by them. Empty while the swarm does not allow subagents.
 * @param {{ subagents: { enabled: boolean, agentIds: string[] } }} swarm
 * @param {Record<string, { code: string, description: string, mode: string }>} agents
 * @param {{ launches?: string[] } | null} [caller]
 * @returns {{ agentId: string, code: string, description: string }[]}
 */
export function launchableOf(swarm, agents, caller = null) {
  return launchIds(swarm, caller)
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
 * A finished launch as the model reads it, wrapped as Kilo Code's task tool wraps it. A failed one says how to resume
 * it where the harness lets a finished subagent be continued (`resumable`).
 * @param {{ taskId: string, state: "completed" | "error" | "running", text: string, resumable: boolean }} input
 * @returns {string}
 */
export function taskText({ taskId, state, text, resumable }) {
  const tag = state === "error" ? "task_error" : "task_result";
  const hint = resumeHint(taskId);
  const body = state === "error" && resumable && !text.includes(hint) ? `${text}\n${hint}` : text;
  return [`<task id="${taskId}" state="${state}">`, `<${tag}>`, body, `</${tag}>`, "</task>"].join("\n");
}

/** Kilo Code's advice after a background launch (tool/task.ts `BACKGROUND_STARTED`), the same for one that waits. */
const BACKGROUND_ADVICE = [
  "DO NOT sleep, poll for progress, ask the task for status, or duplicate this task's work — avoid working with the same files or topics it is using.",
  "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
];

/**
 * Sent when a launch runs in the background. Kilo Code's `BACKGROUND_STARTED` (tool/task.ts).
 * @param {string} taskId
 * @returns {string}
 */
export function backgroundText(taskId) {
  return [
    `<task id="${taskId}" state="running">`,
    "The task is working in the background. You will be notified automatically when it finishes.",
    ...BACKGROUND_ADVICE,
    "</task>",
  ].join("\n");
}

/**
 * Sent when a launch in the background waits for a free place: it returned at once, as every background launch
 * does, and starts by itself. Kilo Code's background text, with its first line saying the wait.
 * @param {string} taskId
 * @param {number} parallel  the swarm's limit at the same time
 * @param {{ perCaller?: boolean }} [options]  whether the limit counts the caller's own subagents alone
 * @returns {string}
 */
export function backgroundWaitingText(taskId, parallel, { perCaller = false } = {}) {
  return [
    `<task id="${taskId}" state="waiting">`,
    `${perCaller ? "You run" : "Your swarm runs"} ${count(parallel)} at a time, so the task waits for a free place and starts by itself when one finishes. You will be notified automatically when it finishes.`,
    ...BACKGROUND_ADVICE,
    "</task>",
  ].join("\n");
}

/**
 * Sent when a continuation, a message, or a wait names a subagent whose launch, or an earlier continuation, still
 * waits for a place. To the caller, who will receive its answer, it says so.
 * @param {string} name
 * @param {{ caller?: boolean }} [options]  whether it is sent to the agent that launched it
 * @returns {string}
 */
export function notStartedText(name, { caller = false } = {}) {
  const text = `${name} has not started yet: it waits for a free place and starts by itself.`;
  return caller ? `${text} Its answer will come to you as a message.` : text;
}

/**
 * Sent to the caller of a background launch that waited for a place and then could not start.
 * @param {string} taskId
 * @param {string} reason
 * @returns {string}
 */
export function startFailedText(taskId, reason) {
  return `${taskId} could not start after waiting for a place: ${reason}`;
}

/**
 * The error a waiting launch ends with when another agent stops it before it starts.
 * @param {string} taskId
 * @param {string} by  the name of the agent that stopped it
 * @returns {string}
 */
export function stoppedWaitingText(taskId, by) {
  return `${by} stopped ${taskId} before it started; nothing of it ran.`;
}

/** How list_agents says a subagent that waits for a free place. */
export const WAITING_STATUS = "waiting for a free place";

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
