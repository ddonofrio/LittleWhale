// A run of a workflow, shared by the server and the browser. A run takes a copy of its workflow when it is
// launched, logs to a log group, and works in an environment: a folder that is the only place its agents may
// read and write. The run says whose turn it is: a user node that may write, or the harness nodes still working on
// what they were sent. See web/README.md, "Runs".
//
// The rules of the turn, which a runtime will follow: the user's message goes to every node its arrows reach; the
// harnesses among them work, and when the last one has answered, the turn comes back to the user who wrote. No
// runtime runs harnesses yet, so a harness that is sent something keeps working until one exists.
import { uniqueLabel } from "./workflow.js";

export const LIMITS = { name: 120, text: 16000, messages: 1000, folder: 1024 };
export const STATUSES = ["running", "paused", "stopped"];
/** A run in progress, which shows an icon on the desktop. */
export const isActive = (run) => run.status === "running" || run.status === "paused";

const pad = (n) => String(n).padStart(2, "0");

/** The default name of a run, its log group, and its environment: the workflow's name, the date, and the time. */
export function defaultRunName(workflowName, date = new Date()) {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${workflowName} ${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`.slice(0, LIMITS.name);
}

/** A folder name made from an environment's name: characters a file system may refuse become "-". */
export function folderName(name) {
  const safe = name
    .trim()
    .replace(/[^A-Za-z0-9 ._-]+/g, "-")
    .replace(/^[.\s-]+|[.\s]+$/g, "");
  return safe || "environment";
}

/** A name not yet taken among `names`, numbered like workflow nodes: "Name", "Name (1)", ... */
export function freeName(name, names) {
  return uniqueLabel(name.trim().slice(0, LIMITS.name) || "Run", names).slice(0, LIMITS.name);
}

/** Where a run starts: the user's turn when the start is a user node, otherwise the start harness works. */
export function startState(workflow) {
  const start = workflow.nodes.find((node) => node.id === workflow.startId);
  if (!start) return { turn: null, waitingOn: [], replyTo: null };
  return start.kind === "user" ? { turn: start.id, waitingOn: [], replyTo: null } : { turn: null, waitingOn: [start.id], replyTo: null };
}

/** The nodes a node's arrows reach, in the order the arrows were drawn. */
export function targetsOf(workflow, nodeId) {
  return workflow.edges.filter((edge) => edge.from === nodeId).map((edge) => edge.to);
}

/**
 * The user whose turn it is writes `text`. It goes to every node the user's arrows reach. The harnesses among them
 * work on it, and the turn comes back to this user when all of them have answered; with no harness among them,
 * the turn passes to the first user it reached. Returns the new run, or an error message.
 */
export function sendFromUser(run, text, at = new Date().toISOString()) {
  const message = typeof text === "string" ? text.trim() : "";
  if (run.status !== "running") return { error: "The run is not running." };
  if (!run.turn) return { error: "It is not the user's turn." };
  if (!message || message.length > LIMITS.text) return { error: `Write a message of 1 to ${LIMITS.text} characters.` };
  if (run.messages.length >= LIMITS.messages) return { error: "The run holds as many messages as it can." };
  const workflow = run.workflow;
  const to = targetsOf(workflow, run.turn);
  if (!to.length) return { error: "No arrow leaves this user, so the message has nowhere to go." };
  const kinds = new Map(workflow.nodes.map((node) => [node.id, node.kind]));
  const harnesses = to.filter((id) => kinds.get(id) === "harness");
  const sent = { id: `m${run.messages.length + 1}`, from: run.turn, to, text: message, at };
  const next = harnesses.length
    ? { turn: null, waitingOn: harnesses, replyTo: run.turn }
    : { turn: to.find((id) => kinds.get(id) === "user") ?? null, waitingOn: [], replyTo: null };
  return { run: { ...run, ...next, messages: [...run.messages, sent] } };
}

/**
 * A harness the run waits on answers. Its answer goes back to the user who wrote; when it is the last harness to
 * answer, that user's turn begins. Returns the new run, or an error message. Only a runtime calls this.
 */
export function harnessAnswer(run, nodeId, text, at = new Date().toISOString()) {
  if (!run.waitingOn.includes(nodeId)) return { error: "The run is not waiting on this node." };
  const message = typeof text === "string" ? text.trim().slice(0, LIMITS.text) : "";
  const waitingOn = run.waitingOn.filter((id) => id !== nodeId);
  const to = run.replyTo ? [run.replyTo] : targetsOf(run.workflow, nodeId);
  const answer = { id: `m${run.messages.length + 1}`, from: nodeId, to, text: message, at };
  const done = !waitingOn.length;
  return {
    run: {
      ...run,
      waitingOn,
      turn: done ? run.replyTo : run.turn,
      replyTo: done ? null : run.replyTo,
      messages: [...run.messages, answer],
    },
  };
}

/** A run back at its start, with no messages, running on a fresh copy of its workflow. */
export function restartRun(run, workflow) {
  return { ...run, workflow, status: "running", ...startState(workflow), messages: [], startedAt: new Date().toISOString() };
}

const UUID = /^[a-f0-9-]{36}$/;
const isText = (value, max) => typeof value === "string" && value.length <= max;

/** Check a stored run and return it, or null when it is malformed. `normalizeWorkflow` checks its copy. */
export function normalizeRun(value, normalizeWorkflow) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, workflowId, name, logGroupId, environmentId, status, startedAt, turn = null, waitingOn = [], replyTo = null, messages = [] } = value;
  if (![id, workflowId, logGroupId, environmentId].every((part) => typeof part === "string" && UUID.test(part))) return null;
  if (!isText(name, LIMITS.name) || !STATUSES.includes(status) || !isText(startedAt, 40)) return null;
  const workflow = normalizeWorkflow(value.workflow);
  if (!workflow) return null;
  const ids = new Set(workflow.nodes.map((node) => node.id));
  const known = (nodeId) => typeof nodeId === "string" && ids.has(nodeId);
  if ((turn !== null && !known(turn)) || (replyTo !== null && !known(replyTo))) return null;
  if (!Array.isArray(waitingOn) || !waitingOn.every(known)) return null;
  if (!Array.isArray(messages) || messages.length > LIMITS.messages) return null;
  const kept = messages.filter(
    (m) => m && known(m.from) && Array.isArray(m.to) && m.to.every((to) => typeof to === "string") && isText(m.text, LIMITS.text) && isText(m.at, 40) && isText(m.id, 20),
  );
  return { id, workflowId, name, logGroupId, environmentId, status, startedAt, workflow, turn, waitingOn, replyTo, messages: kept };
}
