// What the agents, their parents, the user, and a run's log read from the smart-planner feature. The messages to an
// agent name its current task and what to do now, and nothing else of the plan. Pure functions; plugin.mjs sends them.
import { currentTask, leftItems, leftTasks, openTasks, returnedTasks } from "./tree.mjs";
import { oneLine, progressOf, timesText } from "./rules.mjs";

/** The source kind of every message this feature sends an agent. */
export const SOURCE = "littlewhale-smart-planner";

/** A task as an agent reads it. */
export const taskOf = (task) => (task.detail ? `${task.title}. ${task.detail}` : task.title);

/** Where the current task stands, such as "task 2 of 6". */
const place = (node) => {
  const { place: at, total } = progressOf(node);
  return `task ${at} of ${total}`;
};

const giver = (node) => (node.parent === null ? "the user" : "whoever launched you");

/** Told to an agent when its planner gave it another current task, or changed how it reads. */
export function currentText(node) {
  const task = currentTask(node);
  return `Your current task (${place(node)}): ${taskOf(task)}\nWhen its result is there, call task_done.`;
}

/** Where an agent's answer goes, told whenever it is about to write it: only its last message arrives. */
export const answerText = (node) => `Your next message is your answer to ${giver(node)}, and the only one they read. Write it whole: what you did, and everything they need of what came out of it, also what you wrote before.`;

/** Told to an agent whose last task ended. */
export const finishedText = (node) => `No task is left. ${answerText(node)}`;

/** Told to an agent whose answer was held: what it wrote has not arrived, and will have to be written again. */
const heldText = (node) => `What you just wrote did not reach ${giver(node)}: when the work is done, write your answer again, whole.`;

/** The answers of the agent's own task tools. None is an error: each says what to do now. */
export const TOOL_ANSWERS = {
  /** Nothing to report: the planner has not started, or wrote no task. */
  nothingToReport: (node) => `There is no task list yet, so there is nothing to report. Go on with the work you were given, and when it is done, write your answer to ${giver(node)}.`,
  /** Nothing to ask a planner about, for the same reason. */
  nothingToAsk: "There is no task list yet: how you do the work you were given is yours to decide. Go on with it.",
  /** Every task had ended before. */
  finished: finishedText,
  /** The task ended (`what`: done, dropped, or left); the next one, or the way to deliver. */
  ended: (what, task, node) => `${what}: ${task.title}.\n${currentTask(node) ? currentText(node) : finishedText(node)}`,
  /** Before `ended`, when the outcome given was longer than a line. */
  shortened: (node) => `Only a line of that outcome is kept, and ${giver(node)} will not see it. What you found belongs in your final answer.\n`,
  /** A change was accepted. */
  changed: (node) => `Your planner changed your task.\n${currentText(node)}`,
  /** A request was refused. */
  refused: (why, node) => `Your planner keeps this task: ${why}\n${currentText(node)}`,
  /** The planner failed, in a way that waiting does not cure. */
  unanswered: (node) => `Your planner could not decide on it, so your task stays as it is. Go on with it.\n${currentText(node)}`,
  /** Something was left for the parent, and the agent goes on: with its task, or without a planner with its work. */
  noted: (node, task) => `Noted; ${giver(node)} will read it with your answer. Go on${task ? ` with your current task: ${task.title}` : " with the rest"}.`,
  /** The same thing was left before: nothing is added, and the agent goes on with its work. */
  alreadyLeft: (node, task) => `You have already left this, and once is enough: ${giver(node)} will read it with your answer. Use your other tools now to go on with ${task ? `your current task: ${task.title}` : "the work you were given"}.`,
};

/** Sent to an agent that answered with tasks open, the first time, by rule. */
export function refusedText(node) {
  return `Not yet: ${openTasks(node).length} of your ${node.tasks.length} tasks are open.\n${currentText(node)}\nIf it should be dropped or changed, ask with task_cancel_request or task_change_request. If it cannot go on without ${giver(node)}, use leave_pending and go on with the next one.\n${heldText(node)}`;
}

/** Sent to an agent whose answer the output limit cut. */
export const cutText = (node) => `Your last reply was cut off before its end. Go on in smaller steps.${currentTask(node) ? `\n${currentText(node)}` : ""}`;

/** Sent to an agent its planner sends back. */
export const sentBackText = (message, node) => `Your planner read your answer. It is not finished: ${message}${currentTask(node) ? `\n${currentText(node)}` : ""}\n${heldText(node)}`;

/** The planner helps an agent that is on its task: advice, which the agent weighs against what it sees. */
export function helpText(line, node) {
  const task = currentTask(node);
  return `This is your planner, with help for ${task ? `your current task, "${task.title}"` : "your work"}: ${line} Use it as far as it fits what you see. ${task ? "The task stays the same." : ""}`.trim();
}

/** The planner asks whether the agent is still on its task. */
export function askText(line, node) {
  const task = currentTask(node);
  return task
    ? `Hi, this is your planner. ${line} Just to confirm: are you still working on your current task, "${task.title}"? That task is all you have to do now. If it is complete, call task_done.`
    : `Hi, this is your planner. ${line} Just to confirm: is this part of what you were asked? Do that and nothing beyond it.`;
}

/** The planner is sure that the agent left its task: back to it, or deliver when nothing is open. */
export function firmText(line, node) {
  const task = currentTask(node);
  return task
    ? `This is your planner. ${line} That is not part of your task. Stop it here and go back to your current task, "${task.title}". If that is complete, call task_done.`
    : `This is your planner. ${line} That goes past what you were asked. Stop here. ${answerText(node)}`;
}

/** Ended tasks an orientation names; the ones before them are counted. */
const ORIENTATION_DONE = 10;

/**
 * What an agent reads first after its context was cut.
 * @param {import("./tree.mjs").PlanNode} node
 * @param {{ needed: string, keep: string, asked: string | null }} input  `needed`, `keep`: the planner's words, empty
 *   when it failed; `asked`: what the agent was asked, when its context no longer holds it
 * @returns {string}
 */
export function orientationText(node, { needed, keep, asked }) {
  const lines = ["Part of your earlier conversation was cleared to make room. This is where you are."];
  if (asked) lines.push(`\nWhat you were asked:\n${asked}`);
  if (node.goal) lines.push(`\nThe goal: ${node.goal}`);
  const ended = node.tasks.filter((task) => ["done", "cancelled", "blocked"].includes(task.status));
  if (ended.length) {
    const shown = ended.slice(-ORIENTATION_DONE);
    const word = { done: "", cancelled: "dropped: ", blocked: "left for later: " };
    lines.push("\nAlready finished:", ...(ended.length > shown.length ? [`- ${ended.length - shown.length} earlier tasks`] : []), ...shown.map((task) => `- ${word[task.status]}${task.title}${task.outcome ? ` (${task.outcome})` : ""}`));
  }
  if (needed) lines.push(`\nWhat you need to go on: ${needed}`);
  if (keep) lines.push(`\nKeep to this: ${keep}`);
  lines.push(`\n${currentTask(node) ? currentText(node) : node.tasks.length ? finishedText(node) : "Go on with the work you were given."}`);
  return lines.join("\n");
}

/** Told to a launched agent after each compaction before the one at which its work goes back, last of what it reads. */
export const compactedText = (node) => `Your context has been compacted ${timesText(node.compactions)}: this work is very big for one agent, and it is taking too long. Consider whether you can finish it. If you cannot, give it back to ${giver(node)}: answer now with what you have done, ask for the rest to be split, and leave what is left with leave_pending.`;

/** What an agent leaves, as lines for its parent; empty when it leaves nothing. `open`: tasks it delivered open. */
export function leftText(node, { reviewed = true, open = [] } = {}) {
  const parts = [];
  const items = leftItems(node).map((item) => `- ${item.text}`);
  if (items.length) parts.push(`Waiting for you:\n${items.join("\n")}`);
  // A task left with an item of the list says no more than its title: the item is above it.
  const said = new Set(node.pending.map((item) => oneLine(item.text)));
  const undone = [...leftTasks(node).map((task) => `- ${task.title}${task.outcome && !said.has(task.outcome) ? `: ${task.outcome}` : ""}`), ...open.map((task) => `- ${task.title}`)];
  if (undone.length) parts.push(`Not finished:\n${undone.join("\n")}`);
  // Tasks beyond the most one agent has: new work for its parent, which nothing blocks.
  const back = returnedTasks(node).map((item) => `- ${item.text}`);
  if (back.length) parts.push(`This was more work than one agent takes. ${node.name} did what its answer says; each of these is still to do, and is for a fresh agent:\n${back.join("\n")}`);
  if (!reviewed) parts.push("(This answer was not reviewed: the planner failed.)");
  return parts.join("\n\n");
}

/** An answer with what is left after it. */
export const withLeft = (text, left) => (left ? `${text.trimEnd()}\n\n${left}` : text);

/** Before what is left of an agent whose planner could not say it: the open tasks of its plan, or what it was asked. */
const UNDIVIDED = Object.fromEntries(Object.entries({ plan: "its plan as it was last written", request: "what it was asked" }).map(([from, what]) => [from, `What is left was not divided. This is ${what}, which may be out of date: some of it may be done already. Launch what is really left again divided into small pieces, a fresh subagent for each:`]));

/**
 * The result a parent reads in place of the answer of a subagent whose work is too much for one: its planner stopped
 * it, or its context was compacted too often.
 * @param {import("./tree.mjs").PlanNode} node
 * @param {{ why?: string, parts: string[], done?: string, compacted?: boolean, undivided?: "plan" | "request" | null }} input
 *   `why`: its planner's reason; `done`: all that is done, as its planner says it at this moment, a line for each, in
 *   place of the plan's done tasks, which are given when it says nothing; `compacted`: that the compactions ended it;
 *   `undivided`: that its planner failed, so `parts` are the open tasks of its plan, or what it was asked
 */
export function splitText(node, { why, parts, done: said = "", compacted = false, undivided = null }) {
  // What went back before is part of what is left, and is given with it.
  const own = leftText({ ...node, tasks: [], pending: leftItems(node) });
  const now = said.split("\n").map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean);
  const done = (now.length ? now : node.tasks.filter((task) => task.status === "done").map((task) => `${task.title}${task.outcome ? ` (${task.outcome})` : ""}`)).map((line) => `- ${line}`);
  const left = [...parts, ...returnedTasks(node).map((item) => item.text)];
  return [
    `<task id="${node.name}" state="stopped">`,
    compacted ? `This work was too much for one subagent: its context was compacted ${timesText(node.compactions)} and it could not finish, so it was stopped.` : `This work was too much for one subagent, so its planner stopped it. ${why}`,
    ...(done.length ? ["Finished before that:", ...done] : ["Nothing of it was reported finished; some may be there already."]),
    undivided ? UNDIVIDED[undivided] : left.length > 1 || !compacted ? "Launch what is left again, split: a fresh subagent for each part." : "What is left is still one piece. Launch it again divided into smaller ones, a fresh subagent for each:",
    ...left.map((part) => `- ${part}`),
    ...(own ? [own] : []),
    "</task>",
  ].join("\n");
}

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** One decision of a planner, in a few words, for a run's log. */
function decisionText({ tool, args }) {
  const short = (text) => (String(text ?? "").length > 160 ? `${String(text).slice(0, 160)}…` : String(text ?? ""));
  const titles = (tasks) => tasks.map((task) => task.title).join("; ");
  const wentBack = ({ returned }) => (returned ? `; went back to whoever launched it: ${short(returned.join("; "))}` : "");
  switch (tool) {
    case "set_goal": return `goal: ${short(args.goal)}`;
    case "write_tasks": return `wrote ${count(args.tasks.length, "task")}: ${short(titles(args.tasks))}${args.finished.length ? `; finished before: ${short(titles(args.finished))}` : ""}${wentBack(args)}`;
    case "add_tasks": return `added ${count(args.tasks.length, "task")}: ${short(titles(args.tasks))}${wentBack(args)}`;
    case "mark_task": return `task ${args.task} ${args.status}: ${short(args.outcome)}${wentBack(args)}`;
    case "message_agent": return `${{ help: "helped", ask: "asked", firm: "told" }[args.kind]} the agent: ${short(args.line)}`;
    case "finish_review": return `${args.after_minutes ? `looks again after ${count(Number(args.after_minutes), "minute")}` : "looks again when it is due"}${args.note ? `; note: ${short(args.note)}` : ""}`;
    case "split_work": return `stopped the agent, to be split into ${count(args.parts.length, "part")}: ${short(args.why)}${args.done ? `; done: ${short(args.done)}` : ""}`;
    case "give_back": return `gave its work back in ${count(args.parts.length, "part")}${args.done ? `; done: ${short(args.done)}` : ""}`;
    case "let_through": return "let the answer through";
    case "send_back": return `sent the agent back: ${short(args.message)}`;
    case "accept": return "dropped the task";
    case "accept_change": return `changed the task to: ${short(args.title)}`;
    case "refuse": return `refused: ${short(args.why)}`;
    case "orient": return `oriented the agent: ${short(args.needed)}`;
    default: return tool;
  }
}

/** Why a review ran, for a run's log. */
const WHY = {
  start: "the work has grown long enough to plan", minutes: "its time was due", message: "the user wrote", large: "the task is long",
  corrected: "corrected often", delivery: "the agent wants to deliver", cancel: "asked to drop its task", change: "asked to change its task", compaction: "the agent's context was cut", return: "the agent's context was compacted too often",
};

/** Why a review ran, as its record says it. */
export const reasonText = (why) => WHY[why];

/** One review in a line, for a run's log. */
export function reviewLine({ name, number, why, decided, shown, usage, requests, ms, error }) {
  const what = decided.filter((item) => item.ok).map(decisionText).join(" | ") || "decided nothing";
  const seen = `${shown.messages} messages${shown.dropped ? ` (${shown.dropped} older left out)` : ""}, about ${shown.tokens} of ${shown.window} tokens`;
  return `Planner of ${name}, review ${number} (${WHY[why]}): ${error ? `failed: ${error}` : what}. Read ${seen}; ${count(requests, "request")}, ${usage.input} in, ${usage.output} out, ${seconds(ms)}.`;
}

/** What became of a task, in a line, for a run's log. */
export function taskLine(name, task, node) {
  const now = currentTask(node);
  return `${name}: task ${task.id} ${task.status}, "${task.title}"${task.outcome ? `: ${task.outcome}` : ""} (${count(task.calls, "call")}). ${now ? `Now on task ${now.id}, "${now.title}".` : "No task is left."}`;
}
