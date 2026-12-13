// A run of a workflow, shared by the server and the browser. A run takes a copy of its workflow when it is
// launched, logs to a log group, and works in an environment: a folder that is the only place its agents may
// read and write. The run says whose turn it is: a user node that may write, or the harness nodes still working on
// what they were sent. See web/README.md, "Runs".
//
// The rules of the turn: the user's message goes to every node its arrows reach; the harnesses among them work on
// the engine (web/run-nodes.mjs), and when the last one has answered, the turn comes back to the user who wrote.
// While harnesses work, the user may queue messages, which go out when the turn comes back, steer a queued one
// into the harnesses' work, or stop them. A user node with no arrow out is where a workflow ends: an answer that
// reaches it finishes the run, and shows there as its result. A harness with an arrow to itself works on its own
// answers again and again: such a run ends only when the user stops it. A run keeps its newest `LIMITS.messages`
// messages, and pauses when harness answers keep failing (`ERRORS_BEFORE_PAUSE`).
import { isLoop, uniqueLabel } from "./workflow.js";

export const LIMITS = { name: 120, text: 16000, messages: 1000, folder: 1024, queue: 20, context: 4000, interactions: 200, feedback: 4000, attachments: 10, imageBytes: 5 * 1024 * 1024, fileChars: 1024 * 1024, attachmentName: 200 };
/** The images a message may carry, by type; any other file goes as text, or not at all. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/**
 * What a message's attachments are, as the run keeps them: `{ id, name, kind: "image" | "text", mimeType?, size }`.
 * Their contents are kept apart, in the run's logs, by `id`. Returns the kept list, or null when one is malformed.
 */
export function normalizeAttachments(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > LIMITS.attachments) return null;
  const kept = [];
  for (const item of value) {
    if (!item || typeof item.id !== "string" || !/^[\w-]{1,80}$/.test(item.id) || typeof item.name !== "string" || !item.name || item.name.length > LIMITS.attachmentName) return null;
    if (item.kind !== "image" && item.kind !== "text") return null;
    if (item.kind === "image" && !IMAGE_TYPES.includes(item.mimeType)) return null;
    kept.push({ id: item.id, name: item.name, kind: item.kind, ...(item.kind === "image" ? { mimeType: item.mimeType } : {}), size: Number.isInteger(item.size) && item.size >= 0 ? item.size : 0 });
  }
  return kept;
}

/** How many harness answers in a row may be errors that go on to a harness before the run pauses. */
export const ERRORS_BEFORE_PAUSE = 3;
/** What the journal says when a run pauses after `ERRORS_BEFORE_PAUSE` errors in a row. */
export const PAUSED_AFTER_ERRORS = "Paused: three answers in a row were errors. Resume the run to try again.";

/** What the journal says when a run pauses because the user stopped the own agent of a harness that loops. */
export const pausedAfterStop = (label) => `Paused: ${label} was stopped. Resume the run to start its next cycle.`;

/** The number of a message's id, `m<n>`, or 0. */
const numberOf = (id) => Number(/^m(\d+)$/.exec(id ?? "")?.[1] ?? 0);

/**
 * The run's messages with `added` after them, each given the next id, the oldest dropped beyond `LIMITS.messages`.
 * Ids keep increasing when old messages are gone: the next is one more than the last message's number.
 */
export function withMessages(messages, ...added) {
  let next = Math.max(numberOf(messages.at(-1)?.id), messages.length) + 1;
  const all = [...messages, ...added.map((message) => ({ id: `m${next++}`, ...message }))];
  return all.length > LIMITS.messages ? all.slice(all.length - LIMITS.messages) : all;
}

/** Whether a message is a harness's answer: what it said when its work ended, asked for or not. */
const isAnswer = (message, kinds) => kinds.get(message.from) === "harness" && !message.notice && !message.note && !message.show && !message.steer && !(message.scheduled && !message.unasked);

/**
 * How many harness answers in a row, counting back from the run's newest message, are errors. Notices, notes, shows,
 * and the users' messages do not break the row; an answer that is not an error does, and so does the notice of a
 * pause the row caused.
 */
export function errorsInARow(run) {
  const kinds = new Map(run.workflow.nodes.map((node) => [node.id, node.kind]));
  let count = 0;
  for (let index = run.messages.length - 1; index >= 0; index--) {
    const message = run.messages[index];
    if (message.pausedAfterErrors) break;
    if (!isAnswer(message, kinds)) continue;
    if (!message.error) break;
    count++;
  }
  return count;
}

/**
 * A run whose newest answer, an error going on to a harness, is the `ERRORS_BEFORE_PAUSE`th error in a row pauses,
 * and the journal says so; Resume sends the waiting harnesses their input again. Other runs are returned as they are.
 */
function pauseAfterErrors(run, nodeId, at) {
  const kinds = new Map(run.workflow.nodes.map((node) => [node.id, node.kind]));
  const answer = run.messages.at(-1);
  if (run.status !== "running" || !answer?.error || !answer.to.some((id) => kinds.get(id) === "harness")) return run;
  if (errorsInARow(run) < ERRORS_BEFORE_PAUSE) return run;
  const notice = { from: nodeId, to: usersOf(run, nodeId), text: PAUSED_AFTER_ERRORS, at, notice: "warn", pausedAfterErrors: true };
  return { ...run, status: "paused", messages: withMessages(run.messages, notice) };
}

/**
 * A run whose newest answer says the user stopped a harness, and goes back to that harness along its arrow to itself,
 * pauses, and the journal says so: the stop is not undone by the next cycle at once. Resume starts that cycle.
 */
function pauseAfterStop(run, nodeId, at) {
  const answer = run.messages.at(-1);
  if (run.status !== "running" || !answer?.stopped || !answer.to.includes(nodeId)) return run;
  const label = run.workflow.nodes.find((node) => node.id === nodeId)?.label || nodeId;
  const notice = { from: nodeId, to: usersOf(run, nodeId), text: pausedAfterStop(label), at, notice: "warn" };
  return { ...run, status: "paused", messages: withMessages(run.messages, notice) };
}

/** A message's text, or what stands for it when only attachments carry it. */
const bodyOf = (text, attachments) => (text ? text : attachments.length ? `(${attachments.map((item) => item.name).join(", ")})` : "");
/** What an approval offers, in the engine's words: allow this call, allow such calls from now on, or refuse it. */
/** The answers an approval may offer, as the engine names them; an approval offers some of them, `reject` always. */
export const APPROVAL_CHOICES = ["once", "always", "allow-rest-full", "reject"];
/** How long an "always" may last: this call, the agent's turn, every node in this folder, every node of the engine. */
export const APPROVAL_LASTS = ["once", "turn", "environment", "engine"];
/** What became of an interaction once closed. */
export const INTERACTION_OUTCOMES = ["allowed", "rejected", "answered", "expired", "cancelled"];

const texts = (value, max, count = 50) => (Array.isArray(value) ? value.filter((item) => typeof item === "string").map((item) => item.slice(0, max)).slice(0, count) : []);

/** What an approval asks, kept in the run: the engine's fields, the asking agent's name, and what it may answer. */
function approvalFields(request) {
  const choices = texts(request.choices, 40).filter((choice) => APPROVAL_CHOICES.includes(choice));
  return {
    agent: typeof request.agent === "string" ? request.agent : null,
    agentName: typeof request.agentName === "string" ? request.agentName.slice(0, 200) : null,
    parent: typeof request.parent === "string" ? request.parent : null,
    tool: typeof request.tool === "string" ? request.tool : null,
    reason: typeof request.reason === "string" ? request.reason.slice(0, LIMITS.context) : null,
    permission: typeof request.permission === "string" ? request.permission.slice(0, 200) : null,
    patterns: texts(request.patterns, 2000),
    always: texts(request.always, 2000),
    lasts: APPROVAL_LASTS.includes(request.lasts) ? request.lasts : null,
    choices: choices.includes("reject") ? choices : [...choices, "reject"],
    feedback: request.feedback === true,
    expiresAt: typeof request.expiresAt === "string" ? request.expiresAt.slice(0, 40) : null,
  };
}
export const STATUSES = ["running", "paused", "stopped", "finished"];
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

/** The nodes a node's answers reach: the arrows that carry answers, in the order they were drawn. */
export function targetsOf(workflow, nodeId) {
  return workflow.edges.filter((edge) => edge.from === nodeId && edge.on !== "plan").map((edge) => edge.to);
}

/** The nodes a harness's approved plan reaches: its arrows `on: "plan"`, in the order they were drawn. */
export function planTargetsOf(workflow, nodeId) {
  return workflow.edges.filter((edge) => edge.from === nodeId && edge.on === "plan").map((edge) => edge.to);
}

/** Whether a node is a user with no arrow out: an end of the workflow, where results are delivered. */
export function isEnd(workflow, nodeId) {
  return workflow.nodes.some((node) => node.id === nodeId && node.kind === "user") && !workflow.edges.some((edge) => edge.from === nodeId);
}

/**
 * The user who speaks while harnesses work: the one their answers go back to, else a user with an arrow to a
 * working harness, else the run's first user. Null for a workflow without users.
 */
export function speakerOf(run) {
  const users = run.workflow.nodes.filter((node) => node.kind === "user").map((node) => node.id);
  if (run.turn) return run.turn;
  if (run.replyTo && users.includes(run.replyTo)) return run.replyTo;
  return users.find((id) => run.workflow.edges.some((edge) => edge.from === id && run.waitingOn.includes(edge.to))) ?? users[0] ?? null;
}

/**
 * The user writes `text` while harnesses work: it waits in the run's queue and goes out when a user's turn comes
 * back (flushQueue). Returns the new run, or an error message.
 */
export function queueMessage(run, text, at = new Date().toISOString(), { attachments = [] } = {}) {
  const typed = typeof text === "string" ? text.trim() : "";
  const message = bodyOf(typed, attachments);
  if (run.status !== "running" && run.status !== "paused") return { error: "The run is not running." };
  if (!speakerOf(run)) return { error: "This workflow has no user to write as." };
  if (!message || message.length > LIMITS.text) return { error: `Write a message of 1 to ${LIMITS.text} characters.` };
  const queue = run.queue ?? [];
  if (queue.length >= LIMITS.queue) return { error: `At most ${LIMITS.queue} messages wait in the queue.` };
  const id = `q${Math.max(0, ...queue.map((item) => Number(item.id.slice(1)) || 0)) + 1}`;
  return { run: { ...run, queue: [...queue, { id, text: message, at, ...(attachments.length ? { attachments } : {}) }] } };
}

/** Drop a queued message. */
export function unqueue(run, id) {
  const queue = run.queue ?? [];
  if (!queue.some((item) => item.id === id)) return { error: "No such queued message." };
  return { run: { ...run, queue: queue.filter((item) => item.id !== id) } };
}

/**
 * Steer: a queued message goes now to the harnesses at work, which read it at their next step. It shows in the
 * chat as the speaker's. Returns the new run and the nodes to steer, or an error message.
 */
export function steerMessage(run, id, at = new Date().toISOString()) {
  const item = (run.queue ?? []).find((entry) => entry.id === id);
  if (!item) return { error: "No such queued message." };
  if (run.status !== "running" || !run.waitingOn.length) return { error: "No harness is working to steer." };
  if (item.attachments?.length) return { error: "A message with attachments goes when the turn comes back; it cannot be steered." };
  const from = speakerOf(run);
  const sent = { from, to: [...run.waitingOn], text: item.text, at, steer: true };
  return { run: { ...run, queue: run.queue.filter((entry) => entry.id !== id), messages: withMessages(run.messages, sent) }, nodes: [...run.waitingOn] };
}

/**
 * The user sends a working harness a message of its own, which its agent reads at its next step: it shows in the
 * chat as a steer from the user who speaks for the run. Returns the new run, or an error message.
 */
export function nodeMessage(run, nodeId, text, at = new Date().toISOString()) {
  const message = typeof text === "string" ? text.trim() : "";
  if (!message || message.length > LIMITS.text) return { error: `Write a message of 1 to ${LIMITS.text} characters.` };
  if (run.status !== "running" || !run.waitingOn.includes(nodeId)) return { error: "This harness is not working now." };
  const from = speakerOf(run) ?? nodeId;
  return { run: { ...run, messages: withMessages(run.messages, { from, to: [nodeId], text: message, at, steer: true }) } };
}

/**
 * A harness at work tells the users its arrows reach how it is going, and goes on working: the note neither ends
 * its turn nor becomes anyone's input.
 */
export function harnessNote(run, nodeId, text, at = new Date().toISOString()) {
  const note = typeof text === "string" ? text.trim() : "";
  if (!note || note.length > LIMITS.text) return { error: `Write a note of 1 to ${LIMITS.text} characters.` };
  if (run.status !== "running" || !run.waitingOn.includes(nodeId)) return { error: "This harness is not working now." };
  return { run: { ...run, messages: withMessages(run.messages, { from: nodeId, to: usersOf(run, nodeId), text: note, at, note: true }) } };
}

/** The users a harness's arrows reach, else every user of the run: who hears what the harness says on its own. */
function usersOf(run, nodeId) {
  const users = new Set(run.workflow.nodes.filter((node) => node.kind === "user").map((node) => node.id));
  const reached = run.workflow.edges.filter((edge) => edge.from === nodeId && users.has(edge.to)).map((edge) => edge.to);
  return reached.length ? reached : [...users];
}

/**
 * The engine says something about a harness that is not an answer: a note from building its definition, or a
 * notice while it works. It shows in the chat as the harness's, once per text, and is nobody's input.
 */
export function harnessNotice(run, nodeId, text, { level = "info", at = new Date().toISOString() } = {}) {
  const notice = typeof text === "string" ? text.trim().slice(0, LIMITS.text) : "";
  if (!notice) return { error: "A notice needs text." };
  if (run.messages.some((m) => m.from === nodeId && m.notice && m.text === notice)) return { run };
  return { run: { ...run, messages: withMessages(run.messages, { from: nodeId, to: usersOf(run, nodeId), text: notice, at, notice: level === "warn" || level === "error" ? level : "info" }) } };
}

/**
 * A harness asks the user something: an approval of a tool call or questions. The run holds it, open, until it is
 * answered or closed. `request` is the engine's interaction event. A run holds at most `LIMITS.interactions`: the
 * oldest closed one makes room for a new one, and ids keep increasing.
 */
export function openInteraction(run, nodeId, request, at = new Date().toISOString()) {
  let interactions = run.interactions ?? [];
  if (interactions.length >= LIMITS.interactions) {
    const oldest = interactions.findIndex((item) => item.outcome);
    if (oldest < 0) return { error: "The run holds as many questions as it can." };
    interactions = interactions.filter((_, index) => index !== oldest);
  }
  const last = Math.max(0, ...(run.interactions ?? []).map((item) => Number(/^x(\d+)$/.exec(item.id)?.[1] ?? 0)));
  const id = `x${Math.max(last, (run.interactions ?? []).length) + 1}`;
  const asked = {
    id,
    node: nodeId,
    engineId: String(request.id),
    session: request.session ?? null,
    kind: request.kind === "question" ? "question" : "approval",
    at,
    ...(request.kind === "question" ? { questions: Array.isArray(request.questions) ? request.questions : [] } : approvalFields(request)),
    outcome: null,
    answer: null,
  };
  return { run: { ...run, interactions: [...interactions, asked] } };
}

/** An interaction of a run closes: allowed, rejected, or answered (with what was answered), expired, or cancelled. */
export function closeInteraction(run, id, outcome, answer = null) {
  const asked = (run.interactions ?? []).find((item) => item.id === id);
  if (!asked) return { error: "No such question." };
  if (!INTERACTION_OUTCOMES.includes(outcome)) outcome = "cancelled";
  // Closed already, as the engine said: what was answered is still kept.
  if (asked.outcome && (!answer || asked.answer)) return { run };
  return { run: { ...run, interactions: run.interactions.map((item) => (item.id === id ? { ...item, outcome: item.outcome ?? outcome, ...(answer ? { answer } : {}) } : item)) } };
}

/** The interactions of a run that wait for an answer. */
export const openInteractions = (run) => (run.interactions ?? []).filter((item) => !item.outcome);

/**
 * Check an answer to an interaction and give it in the engine's shape: an approval's `{choice, feedback?, lasts?}`,
 * with a choice it offers, feedback only on a rejection that takes it, and `lasts` only with `always`; or a
 * question's `{answers: [{id, selected, custom?}]}` or `{cancelled: true}`. Returns {response} or {error}.
 */
export function interactionResponse(asked, body) {
  if (asked.kind === "approval") {
    const offered = asked.choices ?? ["once", "reject"];
    if (!offered.includes(body?.choice)) return { error: `Answer this approval with one of: ${offered.join(", ")}.` };
    const feedback = typeof body.feedback === "string" ? body.feedback.trim().slice(0, LIMITS.feedback) : "";
    if (feedback && !(body.choice === "reject" && asked.feedback)) return { error: "Only a rejection of an approval that takes feedback may carry it." };
    if (body.lasts !== undefined && body.lasts !== null && (body.choice !== "always" || !APPROVAL_LASTS.includes(body.lasts))) {
      return { error: `Only "always" may say how long it lasts: ${APPROVAL_LASTS.join(", ")}.` };
    }
    return { response: { choice: body.choice, ...(feedback ? { feedback } : {}), ...(body.lasts ? { lasts: body.lasts } : {}) } };
  }
  if (body?.cancelled === true) return { response: { cancelled: true } };
  const ids = new Set((asked.questions ?? []).map((question) => question.id));
  if (!Array.isArray(body?.answers) || !body.answers.every((item) => ids.has(item?.id) && Array.isArray(item.selected) && item.selected.every((choice) => typeof choice === "string"))) {
    return { error: 'Answer questions with {"answers": [{"id": "<question id>", "selected": ["<option>"], "custom": "<your own words>"}]}, or {"cancelled": true}.' };
  }
  const answers = body.answers.map((item) => ({ id: item.id, selected: item.selected.slice(0, 50), ...(typeof item.custom === "string" && item.custom.trim() ? { custom: item.custom.trim().slice(0, LIMITS.feedback) } : {}) }));
  return { response: { answers } };
}

/** When a user has the turn and messages wait in the queue, they go out together as that user's message. */
export function flushQueue(run) {
  if (run.status !== "running" || !run.turn || !run.queue?.length) return run;
  const attachments = run.queue.flatMap((item) => item.attachments ?? []).slice(0, LIMITS.attachments * LIMITS.queue);
  const sent = sendFromUser({ ...run, queue: [] }, run.queue.map((item) => item.text).join("\n\n"), undefined, { attachments });
  return sent.run ?? run;
}

/**
 * The user stops the harnesses at work. Each says it was stopped, and the turn goes to the speaker; a workflow
 * without users, or whose speaker is an end (a user with no arrow out, who could not write), pauses instead, and
 * Resume sets the harnesses to work again. Queued messages then go out.
 */
export function interruptRun(run, at = new Date().toISOString()) {
  if (run.status !== "running" || !run.waitingOn.length) return { error: "No harness is working." };
  const speaker = speakerOf(run);
  if (!speaker || isEnd(run.workflow, speaker)) return { run: { ...run, status: "paused" } };
  const stopped = run.waitingOn.map((nodeId) => ({ from: nodeId, to: [speaker], text: "Stopped by the user.", at, stopped: true }));
  return { run: flushQueue({ ...run, waitingOn: [], turn: speaker, replyTo: null, messages: withMessages(run.messages, ...stopped) }) };
}

/**
 * The user whose turn it is writes `text`. It goes to every node the user's arrows reach. The harnesses among them
 * work on it, and the turn comes back to this user when all of them have answered; with no harness among them,
 * the turn passes to the first user it reached. Returns the new run, or an error message.
 */
export function sendFromUser(run, text, at = new Date().toISOString(), { context = "", attachments = [] } = {}) {
  const message = bodyOf(typeof text === "string" ? text.trim() : "", attachments);
  if (run.status !== "running") return { error: "The run is not running." };
  if (!run.turn) return { error: "It is not the user's turn." };
  if (!message || message.length > LIMITS.text) return { error: `Write a message of 1 to ${LIMITS.text} characters.` };
  const workflow = run.workflow;
  const to = targetsOf(workflow, run.turn);
  if (!to.length) return { error: "No arrow leaves this user, so the message has nowhere to go." };
  const kinds = new Map(workflow.nodes.map((node) => [node.id, node.kind]));
  const harnesses = to.filter((id) => kinds.get(id) === "harness");
  const sent = { from: run.turn, to, text: message, at, ...(context ? { context: context.slice(0, LIMITS.context) } : {}), ...(attachments.length ? { attachments } : {}) };
  const next = harnesses.length
    ? { turn: null, waitingOn: harnesses, replyTo: run.turn }
    : { turn: to.find((id) => kinds.get(id) === "user") ?? null, waitingOn: [], replyTo: null };
  return { run: { ...run, ...next, messages: withMessages(run.messages, sent) } };
}

/**
 * A harness the run waits on answers. When a user's message set it working, the answer goes back to that user, and
 * the user's turn begins once every harness it reached has answered. Otherwise, as with a workflow that starts at a
 * harness, the answer follows the harness's arrows: the harnesses it reaches start working on it, and the first
 * user it reaches has the next turn once no harness is working. With no harness working and no user to answer, the
 * run has finished; so has a run whose answer reached an end (a user with no arrow out), and a run whose outcome
 * was set (the Workflow Wizard's, when it has built the workflow). `error` marks an answer that says why the
 * harness could not work. With `handover`, the text is the plan the user approved for a new session, and it follows
 * the harness's plan arrows instead, whoever asked. A harness with an arrow to itself is waited on again, and works on
 * its own answer, even when the answer also goes back to a user. An error that goes on to a harness may pause the run
 * (`ERRORS_BEFORE_PAUSE`). In a run a board launched (`run.board`), an answer that is not an error and that the
 * harness has an arrow to an end for follows its arrows instead, whoever asked, and reaching that end finishes the run:
 * this is how a team's call ends. Queued messages go out when a user's turn comes. Returns the new run, or an error
 * message. Only the runtime calls this.
 */
export function harnessAnswer(run, nodeId, text, at = new Date().toISOString(), { error = false, stopped = false, handover = false } = {}) {
  if (!run.waitingOn.includes(nodeId)) return { error: "The run is not waiting on this node." };
  const message = typeof text === "string" ? text.trim().slice(0, LIMITS.text) : "";
  const kinds = new Map(run.workflow.nodes.map((node) => [node.id, node.kind]));
  let waitingOn = run.waitingOn.filter((id) => id !== nodeId);
  let replyTo = run.replyTo;
  let to;
  // A board's run (a team) delivers a harness's answer along its arrow to an end, and so finishes; an error comes back.
  const end = run.board && !handover && !error ? targetsOf(run.workflow, nodeId).find((id) => isEnd(run.workflow, id)) : undefined;
  // The answer goes back to the user whose message the harness works on: the newest input it was sent.
  if (!end && !handover && run.replyTo && kinds.get(run.replyTo) === "user" && inputMessage(run, nodeId)?.from === run.replyTo) {
    const loops = run.workflow.edges.some((edge) => edge.from === nodeId && isLoop(edge, kinds));
    to = loops ? [run.replyTo, nodeId] : [run.replyTo];
    if (loops) waitingOn = [...waitingOn, nodeId];
  } else {
    to = handover ? planTargetsOf(run.workflow, nodeId) : targetsOf(run.workflow, nodeId);
    const harnesses = to.filter((id) => kinds.get(id) === "harness" && !waitingOn.includes(id));
    waitingOn = [...waitingOn, ...harnesses];
    replyTo = end ?? replyTo ?? to.find((id) => kinds.get(id) === "user") ?? null;
  }
  const answer = { from: nodeId, to, text: message, at, ...(error ? { error: true } : {}), ...(stopped ? { stopped: true } : {}), ...(handover ? { handover: true } : {}) };
  const done = !waitingOn.length;
  const ended = done && (!replyTo || isEnd(run.workflow, replyTo) || Boolean(run.outcome));
  const turn = done && !ended ? replyTo : done ? null : run.turn;
  const next = {
    ...run,
    waitingOn,
    turn,
    replyTo: done ? null : replyTo,
    status: ended && run.status !== "stopped" ? "finished" : run.status,
    messages: withMessages(run.messages, answer),
  };
  return { run: flushQueue(pauseAfterStop(pauseAfterErrors(next, nodeId, at), nodeId, at)) };
}

/**
 * What a harness the run waits on is working on: the last message sent to it, with what it carries for harnesses
 * only, or the run's opening words.
 */
export function inputFor(run, nodeId) {
  return inputMessageFor(run, nodeId).text;
}

/** The newest message a node was sent to work on, or null: steers, notes, notices, shows, and schedules are not. */
function inputMessage(run, nodeId) {
  return run.messages.findLast((m) => m.to.includes(nodeId) && !m.steer && !m.scheduled && !m.show && !m.notice && !m.note) ?? null;
}

/**
 * What a harness the run waits on is working on, with the attachments it carries: `{ text, attachments, fresh }`. A
 * message that only stands for its attachments gives them with no text of its own. `fresh` says the message came
 * along an arrow that starts a new conversation; the run's opening words never do.
 */
export function inputMessageFor(run, nodeId) {
  const message = inputMessage(run, nodeId);
  if (!message) return { text: START_TEXT, attachments: [], fresh: false };
  const attachments = message.attachments ?? [];
  const own = attachments.length && message.text === bodyOf("", attachments) ? "" : message.text;
  const fresh = !message.handover && run.workflow.edges.some((edge) => edge.from === message.from && edge.to === nodeId && edge.on !== "plan" && edge.fresh === true);
  return { text: message.context ? `${own}\n\n${message.context}`.trim() : own, attachments, fresh };
}

/**
 * A harness starts a turn nobody in the run asked for: a scheduled task came due, or the harness woke on its own
 * (a background job ended, a goal's round). With a schedule, the journal says which sent it, and what it asks; the
 * message is nobody's input.
 */
export function scheduledMessage(run, nodeId, { schedule, text }, at = new Date().toISOString()) {
  const said = String(text ?? "").trim().slice(0, LIMITS.text) || "(no text)";
  return { run: { ...run, messages: withMessages(run.messages, { from: nodeId, to: [nodeId], text: said, at, scheduled: { id: String(schedule?.id ?? ""), title: String(schedule?.title ?? "").slice(0, 200) } }) } };
}

/**
 * The answer of a turn nobody in the run asked for. It follows the harness's arrows, as an answer of a workflow that
 * starts at a harness does: the harnesses it reaches work on it, and the first user it reaches has the turn once no
 * harness works. A run whose answer reaches an end has finished. Queued messages go out when a user's turn comes.
 */
export function unaskedAnswer(run, nodeId, text, at = new Date().toISOString(), { error = false, scheduled = null } = {}) {
  if (run.status === "stopped" || run.status === "finished") return { error: "The run has ended." };
  const kinds = new Map(run.workflow.nodes.map((node) => [node.id, node.kind]));
  const to = targetsOf(run.workflow, nodeId);
  const answer = { from: nodeId, to, text: (typeof text === "string" ? text.trim() : "").slice(0, LIMITS.text) || "(no answer)", at, unasked: true, ...(error ? { error: true } : {}), ...(scheduled ? { scheduled } : {}) };
  const harnesses = to.filter((id) => kinds.get(id) === "harness" && !run.waitingOn.includes(id));
  const user = to.find((id) => kinds.get(id) === "user") ?? null;
  const waitingOn = [...run.waitingOn, ...harnesses];
  let next;
  if (waitingOn.length) next = { waitingOn, turn: null, replyTo: run.replyTo ?? run.turn ?? user };
  else {
    const turn = run.turn ?? user;
    const ended = !turn || isEnd(run.workflow, turn);
    next = { waitingOn, turn: ended ? null : turn, replyTo: null, status: ended ? "finished" : run.status };
  }
  return { run: flushQueue(pauseAfterErrors({ ...run, ...next, messages: withMessages(run.messages, answer) }, nodeId, at)) };
}

/**
 * A harness asks the client to show something (a `show` event): files (what `present` presents, what `python` or a
 * media tool made), a chart, or an HTML page. It shows in the journal where it happened, and is nobody's input.
 * `show` is `{ kind: "file", files: [{ path, mediaType?, description?, size?, outside? }] }`, `{ kind: "chart", title,
 * description, spec }`, or `{ kind: "html", title, htmlId, network, bytes }` (the page kept in the run's logs).
 */
export function harnessShow(run, nodeId, show, at = new Date().toISOString()) {
  let kept;
  let text;
  if (show?.kind === "file") {
    const files = (Array.isArray(show.files) ? show.files : []).filter((file) => typeof file?.path === "string" && file.path).slice(0, 50).map((file) => ({
      path: file.path.slice(0, 1024),
      ...(typeof file.mediaType === "string" ? { mediaType: file.mediaType.slice(0, 100) } : {}),
      ...(typeof file.description === "string" ? { description: file.description.slice(0, 500) } : {}),
      ...(Number.isInteger(file.size) ? { size: file.size } : {}),
      ...(file.outside ? { outside: true } : {}),
    }));
    if (!files.length) return { error: "Nothing to show." };
    kept = { kind: "file", files };
    text = files.length === 1 ? `Shared ${files[0].path}` : `Shared ${files.length} files`;
  } else if (show?.kind === "chart") {
    const title = String(show.title ?? "").slice(0, 200);
    kept = { kind: "chart", title, description: typeof show.description === "string" ? show.description.slice(0, 2000) : null, spec: show.spec ?? null };
    text = `Chart: ${title || "untitled"}`;
  } else if (show?.kind === "html") {
    if (typeof show.htmlId !== "string") return { error: "Nothing to show." };
    const title = typeof show.title === "string" ? show.title.slice(0, 200) : null;
    kept = { kind: "html", title, htmlId: show.htmlId, network: show.network === true, bytes: Number.isInteger(show.bytes) ? show.bytes : 0 };
    text = `Page: ${title ?? "untitled"}`;
  } else return { error: "Nothing to show." };
  return { run: { ...run, messages: withMessages(run.messages, { from: nodeId, to: usersOf(run, nodeId), text, at, show: kept }) } };
}

/** What a workflow that starts at a harness tells that harness. */
export const START_TEXT = "Begin the work you are here to do.";

/** A run back at its start, with no messages, running on a fresh copy of its workflow. */
export function restartRun(run, workflow) {
  return { ...run, workflow, status: "running", ...startState(workflow), messages: [], queue: [], interactions: [], outcome: null, sessions: {}, resume: null, startedAt: new Date().toISOString() };
}

const UUID = /^[a-f0-9-]{36}$/;
const isText = (value, max) => typeof value === "string" && value.length <= max;

/** How a board's call started: on a new conversation, or on a branch of one saved for its team. */
export const RUN_STARTS = ["fresh", "resumed"];
/** A board's, a ticket's, or an actor's id as a link keeps it: safe as a folder name. */
const LINK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const linkId = (value, max) => typeof value === "string" && value.length <= max && LINK_ID.test(value);
/** A saved session's id, as the engine gives it. */
const SESSION_ID = /^[\w.:-]{1,200}$/;

/**
 * Check the link of a run a board launched, `{ id, ticket, arrival, actor, start }`: the board's id, the ticket it
 * works on and the arrival it was taken at (both null for an idle trigger), the actor (a team) it runs for, and
 * whether it started fresh or resumed. Returns {link} or {error}, a sentence.
 */
export function boardLink(value) {
  const shape = 'A board\'s link is {"id": "<board>", "ticket": "T-1" or null, "arrival": 0 or null, "actor": "<team>", "start": "fresh" or "resumed"}.';
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: shape };
  const { id, ticket = null, arrival = null, actor, start } = value;
  if (!linkId(id, 64) || !(ticket === null || linkId(ticket, 40)) || !(arrival === null || (Number.isInteger(arrival) && arrival >= 0))) return { error: shape };
  if (!linkId(actor, 40) || !RUN_STARTS.includes(start)) return { error: shape };
  return { link: { id, ticket, arrival, actor, start } };
}

/** Whether a board launched the run: such a run is quiet, and kept with its board once it has ended. */
export const isLinked = (run) => Boolean(run?.board);
/** The runs the user launched, which the Runs view, the desktop, and the workspace overview show. */
export const userRuns = (runs) => runs.filter((run) => !isLinked(run));

/**
 * What the session a run resumes had already spent when it was launched, `{ input, output, cost }`, which the run's
 * own cost leaves out; null when it is malformed.
 */
function usageBase(value) {
  if (!value || typeof value !== "object") return null;
  const { input, output, cost } = value;
  return [input, output, cost].every((n) => Number.isFinite(n) && n >= 0) ? { input, output, cost } : null;
}

/** Check a stored run and return it, or null when it is malformed. `normalizeWorkflow` checks its copy. */
export function normalizeRun(value, normalizeWorkflow) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, workflowId, name, logGroupId, environmentId, status, startedAt, turn = null, waitingOn = [], replyTo = null, messages = [], sessions = {}, queue = [], interactions = [], outcome = null } = value;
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
    (m) =>
      m && known(m.from) && Array.isArray(m.to) && m.to.every((to) => typeof to === "string") && isText(m.text, LIMITS.text) && isText(m.at, 40) && isText(m.id, 20) && (m.context === undefined || isText(m.context, LIMITS.context)),
  );
  const keptQueue = (Array.isArray(queue) ? queue : []).filter((item) => item && isText(item.id, 20) && isText(item.text, LIMITS.text) && isText(item.at, 40)).slice(0, LIMITS.queue);
  const keptOutcome = outcome && typeof outcome === "object" && isText(outcome.workflowId, 100) ? { workflowId: outcome.workflowId } : null;
  const keptSessions = Object.fromEntries(
    Object.entries(sessions && typeof sessions === "object" ? sessions : {}).filter(([nodeId, sessionId]) => known(nodeId) && isText(sessionId, 200)),
  );
  const keptInteractions = (Array.isArray(interactions) ? interactions : [])
    .filter((item) => item && isText(item.id, 20) && known(item.node) && isText(item.engineId, 100) && (item.kind === "approval" || item.kind === "question") && isText(item.at, 40))
    .slice(0, LIMITS.interactions);
  // A link that does not hold is no link: the run is malformed rather than taken for one of the user's.
  const linked = value.board === undefined || value.board === null ? { link: null } : boardLink(value.board);
  if (linked.error) return null;
  const { resume } = value;
  const keptResume =
    resume && typeof resume === "object" && workflow.nodes.some((node) => node.id === resume.node && node.kind === "harness") && typeof resume.session === "string" && SESSION_ID.test(resume.session) && typeof resume.fork === "boolean"
      ? { node: resume.node, session: resume.session, fork: resume.fork, ...(usageBase(resume.base) ? { base: usageBase(resume.base) } : {}) }
      : null;
  return { id, workflowId, name, logGroupId, environmentId, status, startedAt, workflow, turn, waitingOn, replyTo, messages: kept, sessions: keptSessions, queue: keptQueue, interactions: keptInteractions, outcome: keptOutcome, board: linked.link, resume: keptResume };
}
