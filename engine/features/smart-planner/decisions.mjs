// What a planner's tool calls do: each call, with the agent's plan as it stands, becomes operations on the plan tree
// (tree.mjs), something to say to the agent, or the end of the review with its outcome, and the answer the planner
// reads. It reads arguments leniently, as a small model writes them. Pure functions; plugin.mjs applies the operations.
import { currentTask, openTasks } from "./tree.mjs";

/** A call the planner has to correct: the message is its result. */
class Refusal extends Error {}

const textArg = (args, name) => {
  const value = args?.[name];
  const text = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  if (!text) throw new Refusal(`${name} is missing. Call the tool again with it.`);
  return text;
};
const optionalText = (args, name) => (typeof args?.[name] === "string" ? args[name].trim() : "");

const wholeArg = (args, name) => {
  const value = Number(args?.[name]);
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : null;
};

/** A list, given as one or as its JSON. */
const listArg = (args, name) => {
  let value = args?.[name];
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  if (!Array.isArray(value) || !value.length) throw new Refusal(`${name} has to be a list with at least one item. Call the tool again with it.`);
  return value;
};

/** Tasks as the plan takes them: a bare text is a task's title. */
const tasksArg = (args) => {
  const tasks = listArg(args, "tasks")
    .map((item) => (typeof item === "string" ? { title: item.trim(), detail: "" } : { title: optionalText(item, "title"), detail: optionalText(item, "detail") }))
    .map((item) => (item.title ? item : { title: item.detail, detail: "" }))
    .filter((item) => item.title);
  if (!tasks.length) throw new Refusal("Each task needs a title. Call the tool again with them.");
  return tasks;
};

const taskArg = (node, args) => {
  const id = wholeArg(args, "task");
  const task = node.tasks.find((item) => item.id === id);
  if (!task) throw new Refusal(node.tasks.length ? `There is no task ${args?.task}. The tasks are: ${node.tasks.map((item) => `${item.id}. ${item.title}`).join("; ")}.` : "There are no tasks yet. Write them with write_tasks.");
  return task;
};

const oneOf = (args, name, values) => {
  const value = optionalText(args, name).toLowerCase();
  if (!values.includes(value)) throw new Refusal(`${name} has to be one of: ${values.join(", ")}.`);
  return value;
};

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isOpen = (task) => task.status === "pending" || task.status === "current";

/**
 * Each tool: `(node, args, review) => { ops?, say?, end?, answer }`. `review.acted`: whether the agent ran a tool in
 * this turn; `review.warned`: whether this review was already told that tasks are open.
 */
const ACT = {
  set_goal: (_node, args) => ({ ops: [{ op: "goal", goal: textArg(args, "goal") }], answer: "Goal written." }),
  write_tasks(node, args) {
    const given = tasksArg(args);
    // A planner often lists the finished tasks again with the rest: they stay as they are.
    const again = given.filter((item) => node.tasks.some((task) => !isOpen(task) && same(task.title, item.title)));
    const tasks = given.filter((item) => !again.includes(item));
    if (!tasks.length) throw new Refusal("All of these tasks have ended already. Write the ones still to do; to open one again, use mark_task with current.");
    return { ops: [{ op: "tasks", tasks }], answer: `Tasks written.${again.length ? ` Left out, as they have ended: ${again.map((item) => item.title).join("; ")}.` : ""}` };
  },
  add_tasks(_node, args) {
    const before = wholeArg(args, "before");
    return { ops: [{ op: "add", tasks: tasksArg(args), ...(before ? { before } : {}) }], answer: "Tasks added." };
  },
  mark_task(node, args) {
    const task = taskArg(node, args);
    const status = oneOf(args, "status", ["done", "cancelled", "left", "current"]);
    const outcome = status === "current" ? "" : optionalText(args, "outcome");
    if (status === "left" && !outcome) throw new Refusal("Say in outcome what is missing for this task.");
    return { ops: [{ op: "mark", task: task.id, status, outcome }], answer: `Task ${task.id} is ${status}.` };
  },
  message_agent(_node, args) {
    return { say: { kind: oneOf(args, "kind", ["help", "ask", "firm"]), line: textArg(args, "line") }, answer: "The agent reads it before its next step." };
  },
  finish_review(_node, args) {
    const note = optionalText(args, "note");
    const afterCalls = wholeArg(args, "after_calls");
    const afterMinutes = wholeArg(args, "after_minutes");
    return { ops: [...(note ? [{ op: "note", text: note }] : []), { op: "review", afterCalls, afterMinutes }], end: { how: "finished" }, answer: "Done." };
  },
  split_work(_node, args) {
    const parts = listArg(args, "parts").map((part) => (typeof part === "string" ? part.trim() : JSON.stringify(part))).filter(Boolean);
    return { end: { how: "split", why: textArg(args, "why"), parts }, answer: "Done." };
  },
  let_through(node, _args, review) {
    const open = openTasks(node);
    if (open.length && review.acted && !review.warned) {
      review.warned = true;
      throw new Refusal(`Still open: ${open.map((task) => `${task.id}. ${task.title}`).join("; ")}. Set each with mark_task (done, cancelled, or left), or call send_back. If the answer has to go as it is, call let_through again: these tasks are then given as not finished.`);
    }
    return { end: { how: "through" }, answer: "Done." };
  },
  send_back(_node, args) {
    return { end: { how: "back", message: textArg(args, "message") }, answer: "Done." };
  },
  accept: () => ({ end: { how: "accepted" }, answer: "Done." }),
  accept_change(node, args) {
    const change = { op: "change", task: currentTask(node)?.id, title: textArg(args, "title"), detail: optionalText(args, "detail") };
    return { ops: [change], end: { how: "accepted" }, answer: "Done." };
  },
  refuse: (_node, args) => ({ end: { how: "refused", why: textArg(args, "why") }, answer: "Done." }),
  orient: (_node, args) => ({ end: { how: "oriented", needed: textArg(args, "needed"), keep: optionalText(args, "keep") }, answer: "Done." }),
};

/** A tool call's arguments: the object its text holds, or null. */
export function argsOf(text) {
  if (text && typeof text === "object") return text;
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * What one call of a planner does.
 * @param {object} input
 * @param {import("./tree.mjs").PlanNode} input.node  the agent's plan as it stands
 * @param {string} input.tool
 * @param {unknown} input.args  the call's arguments: an object, or its text
 * @param {string[]} input.offered  the tools of this review
 * @param {{ acted: boolean, warned?: boolean }} input.review  kept over the calls of one review
 * @returns {{ ok: boolean, args: object, answer: string, ops: object[], say: { kind: "help" | "ask" | "firm", line: string } | null, end: { how: string } | null }}
 *   `ok` false when the call has no effect and `answer` says why
 */
export function decide({ node, tool, args: given, offered, review }) {
  const args = argsOf(given) ?? {};
  const nothing = { ok: false, args, ops: [], say: null, end: null };
  if (!offered.includes(tool)) return { ...nothing, answer: `There is no tool ${tool} here. Your tools are: ${offered.join(", ")}.` };
  if (!argsOf(given)) return { ...nothing, answer: "The arguments are not valid JSON. Call the tool again." };
  try {
    return { ok: true, args, ops: [], say: null, end: null, ...ACT[tool](node, args, review) };
  } catch (error) {
    if (error instanceof Refusal) return { ...nothing, answer: error.message };
    throw error;
  }
}
