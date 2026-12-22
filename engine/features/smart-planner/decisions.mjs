// What a planner's tool calls do: each call, with the agent's plan as it stands, becomes operations on the plan tree
// (tree.mjs), something to say to the agent, or the end of the review with its outcome, and the answer the planner
// reads. It reads arguments leniently, as a small model writes them. Pure functions; plugin.mjs applies the operations.
import { RESULTS, TOOLS } from "./planner-texts.mjs";
import { taskOf } from "./texts.mjs";
import { applyOp, currentTask, isPlanned, openTasks, returnedTasks, tasksBeyond } from "./tree.mjs";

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

/** A list, given as one or as its JSON; null for anything else. */
const asList = (value) => {
  if (typeof value !== "string") return Array.isArray(value) ? value : null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};
const listArg = (args, name) => {
  const value = asList(args?.[name]);
  if (!value?.length) throw new Refusal(`${name} has to be a list with at least one item. Call the tool again with it.`);
  return value;
};

/** The parts work is divided into. */
const partsArg = (args) => listArg(args, "parts").map((part) => (typeof part === "string" ? part.trim() : JSON.stringify(part))).filter(Boolean);

/** What is done, a line for each thing: a text, or a list of them. */
const doneArg = (args) => (asList(args?.done)?.map((item) => (typeof item === "string" ? item.trim() : JSON.stringify(item))).join("\n") ?? optionalText(args, "done"));

/** Tasks as the plan takes them: a bare text is a task's title. */
const tasksArg = (args) => {
  const tasks = listArg(args, "tasks")
    .map((item) => (typeof item === "string" ? { title: item.trim(), detail: "", result: "" } : { title: optionalText(item, "title"), detail: optionalText(item, "detail"), result: optionalText(item, "result").toLowerCase() }))
    .map((item) => (item.title ? item : { ...item, title: item.detail, detail: "" }))
    .filter((item) => item.title);
  if (!tasks.length) throw new Refusal("Each task needs a title. Call the tool again with them.");
  const unsaid = tasks.filter((item) => !RESULTS.includes(item.result));
  if (unsaid.length) throw new Refusal(`Each task has to say what its result is, one of: ${RESULTS.join(", ")}. Missing for: ${unsaid.map((item) => item.title).join("; ")}. Call the tool again with all the tasks.`);
  return tasks;
};

/**
 * Tasks as a plan takes them, without those whose only result is the agent's answer: each task names its result, and
 * a title once given with that one stays the answer for the rest of the review, whatever result it is given next.
 * @param {{ title: string, detail: string, result: string }[]} listed
 * @param {{ answers?: Set<string> }} review
 * @returns {{ tasks: { title: string, detail: string }[], answers: string[] }}
 */
function withoutAnswers(listed, review) {
  review.answers ??= new Set();
  for (const item of listed) if (item.result === "answer") review.answers.add(item.title.toLowerCase());
  const isAnswer = (item) => review.answers.has(item.title.toLowerCase());
  return { tasks: listed.filter((item) => !isAnswer(item)).map(({ title, detail }) => ({ title, detail })), answers: listed.filter(isAnswer).map((item) => item.title) };
}

/** Why tasks were not taken: their only result is the agent's answer. */
const answersText = (titles) => `Not taken, as the agent writes its answer by itself once no task is left: ${titles.join("; ")}.`;

/** What a call gives as finished: each with a title, and what came out of it. */
const finishedArg = (args) =>
  (asList(args?.finished) ?? [])
    .map((item) => (typeof item === "string" ? { title: item.trim(), outcome: "" } : { title: optionalText(item, "title"), outcome: optionalText(item, "outcome") }))
    .filter((item) => item.title);

const given = (value) => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && !value.length);
const extraOf = (value, known) => (value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).filter((key) => !Object.hasOwn(known, key) && given(value[key])) : []);

/**
 * What a call gives that its tool does not take, as sentences for the planner; empty when it takes everything. A
 * planner writes a field it thinks a tool has, and would otherwise believe that it had its effect.
 * @param {string} tool
 * @param {Record<string, unknown>} args
 * @returns {string}
 */
export function notTaken(tool, args) {
  const { properties } = TOOLS[tool];
  const parts = [];
  const names = extraOf(args, properties);
  if (names.length) parts.push(`${tool} takes no ${names.join(" and no ")}, so ${names.length > 1 ? "they were" : "it was"} not taken.`);
  if (properties.tasks) {
    const items = asList(args.tasks) ?? [];
    const inside = [...new Set(items.flatMap((item) => extraOf(item, properties.tasks.items.properties)))].filter((name) => !(tool === "add_tasks" && name === "before"));
    if (inside.length) parts.push(`A task here has only a title, a detail, and a result: its ${inside.join(" and ")} ${inside.length > 1 ? "were" : "was"} not taken.`);
    if (inside.some((name) => ["status", "outcome"].includes(name))) parts.push("Set where a task stands with mark_task.");
    const nameless = items.filter((item) => typeof item !== "string" && !optionalText(item, "title") && !optionalText(item, "detail")).length;
    if (nameless) parts.push(`${nameless} without a title ${nameless > 1 ? "were" : "was"} left out.`);
  }
  if (tool === "mark_task" && optionalText(args, "status").toLowerCase() === "current" && optionalText(args, "outcome")) parts.push("A current task has no outcome, so it was not taken. What the agent has to know, tell it with message_agent.");
  return parts.join(" ");
}

const nodeAfter = (node, ops) => ops.reduce((tree, op) => applyOp(tree, { at: 0, ...op, agent: node.agent }), { agents: { [node.agent]: node } }).agents[node.agent];

/**
 * Operations with the one that sends back the open tasks they leave beyond the most an agent has, and what the planner
 * is told and the record keeps of those. An agent keeps the first; the rest are its parent's to give to others.
 */
function within(most, node, ops) {
  const back = tasksBeyond(nodeAfter(node, ops), most);
  if (!back.length) return { ops, told: "", kept: {} };
  const titles = back.map((task) => task.title);
  return {
    ops: [...ops, { op: "return", tasks: back.map((task) => ({ id: task.id, title: task.title, text: taskOf(task) })) }],
    told: ` One agent has ${most} open ${most === 1 ? "task" : "tasks"} at most, so these went back to whoever launched it, for fresh agents, and are no longer part of its plan: ${titles.join("; ")}.`,
    kept: { returned: titles },
  };
}

/** Tasks a planner writes again after they went back: they stay gone. */
const goneAgain = (node, tasks) => tasks.filter((item) => returnedTasks(node).some((back) => same(back.title, item.title)));
const goneText = (tasks) => (tasks.length ? ` Not taken, as they went back to whoever launched this agent, for fresh agents: ${tasks.map((item) => item.title).join("; ")}.` : "");

/** The open tasks after operations, with the numbers mark_task takes. */
function openAfter(node, ops) {
  const open = openTasks(nodeAfter(node, ops));
  return open.length ? `Open now: ${open.map((task) => `${task.id}. ${task.title}`).join("; ")}.` : "No task is open now.";
}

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
 * Each tool: `(node, args, review, most) => { ops?, say?, end?, args?, answer }`; `args`: what was taken of the call, for
 * the record, when that may not be all of it. `most`: the most open tasks the agent has, or null. `review.acted`: whether the agent ran a tool in this turn;
 * `review.warned`: whether this review was already told that tasks are open; `review.planless`: that there is no plan;
 * `review.answers`: the tasks it gave that were only the answer (`withoutAnswers`).
 */
const ACT = {
  set_goal: (_node, args) => ({ ops: [{ op: "goal", goal: textArg(args, "goal") }], answer: "Goal written." }),
  write_tasks(node, args, review, most) {
    const finished = finishedArg(args);
    // With everything finished there may be no task left to write.
    const { tasks: work, answers } = withoutAnswers(finished.length && !asList(args.tasks)?.length ? [] : tasksArg(args), review);
    const gone = goneAgain(node, work);
    const listed = work.filter((item) => !gone.includes(item) && !finished.some((one) => same(one.title, item.title)));
    // A planner often lists the finished tasks again with the rest: they stay as they are.
    const again = listed.filter((item) => node.tasks.some((task) => !isOpen(task) && same(task.title, item.title)));
    // A call that only says what is finished takes nothing else off the plan.
    const still = listed.length ? [] : openTasks(node).filter((task) => !finished.some((one) => same(one.title, task.title)));
    const tasks = (finished.length || gone.length) && !listed.length ? still.map(({ title, detail }) => ({ title, detail })) : listed.filter((item) => !again.includes(item));
    if (!tasks.length && !finished.length && gone.length) throw new Refusal(`${goneText(gone).trim()} Write only work that is still this agent's.`);
    if (!tasks.length && !finished.length && answers.length) throw new Refusal(`${answersText(answers)} Write the work that is left; when none is, write no task.`);
    if (!tasks.length && !finished.length) throw new Refusal("All of these tasks have ended already. Write the ones still to do; to open one again, use mark_task with current.");
    const { ops, told, kept } = within(most, node, [{ op: "tasks", tasks, finished }]);
    const left = again.length ? ` Left out, as they have ended: ${again.map((item) => item.title).join("; ")}.` : "";
    return { ops, args: { finished, tasks, ...(answers.length ? { answers } : {}), ...kept }, answer: `Tasks written. ${openAfter(node, ops)}${told}${goneText(gone)}${left}${answers.length ? ` ${answersText(answers)}` : ""}` };
  },
  add_tasks(node, args, review, most) {
    const { tasks: work, answers } = withoutAnswers(tasksArg(args), review);
    const gone = goneAgain(node, work);
    const tasks = work.filter((item) => !gone.includes(item));
    if (!tasks.length && gone.length) throw new Refusal(`${goneText(gone).trim()} ${openAfter(node, [])}`);
    if (!tasks.length) throw new Refusal(`${answersText(answers)} ${openAfter(node, [])}`);
    // A planner also writes the place inside the first task; it can mean nothing else there.
    const place = given(args.before) ? args : (asList(args.tasks)[0] ?? {});
    const before = wholeArg(place, "before");
    if (given(place.before) && !openTasks(node).some((task) => task.id === before)) throw new Refusal(`before has to be the number of an open task, and ${place.before} is none. ${openAfter(node, [])} Leave before out to add them at the end.`);
    const { ops, told, kept } = within(most, node, [{ op: "add", tasks, ...(before ? { before } : {}) }]);
    return { ops, args: { tasks, ...(before ? { before } : {}), ...(answers.length ? { answers } : {}), ...kept }, answer: `Tasks added. ${openAfter(node, ops)}${told}${goneText(gone)}${answers.length ? ` ${answersText(answers)}` : ""}` };
  },
  mark_task(node, args, _review, most) {
    const task = taskArg(node, args);
    const status = oneOf(args, "status", ["done", "cancelled", "blocked", "current"]);
    const outcome = status === "current" ? "" : optionalText(args, "outcome");
    if (status === "blocked" && !outcome) throw new Refusal("Say in outcome what is missing for this task.");
    // An ended task taken up again may be one too many.
    const { ops, told, kept } = within(most, node, [{ op: "mark", task: task.id, status, outcome }]);
    return { ops, args: { ...args, ...kept }, answer: `Task ${task.id} is ${status}.${told}` };
  },
  message_agent(_node, args) {
    return { say: { kind: oneOf(args, "kind", ["help", "ask", "firm"]), line: textArg(args, "line") }, answer: "The agent reads it before its next step." };
  },
  finish_review(node, args, review) {
    if (!isPlanned(node) && !review.planless) {
      review.planless = true;
      throw new Refusal("This work has no plan yet. Write the goal with set_goal and the tasks with write_tasks, then call finish_review again.");
    }
    const note = optionalText(args, "note");
    return { ops: note ? [{ op: "note", text: note }] : [], end: { how: "finished", minutes: wholeArg(args, "after_minutes") }, answer: "Done." };
  },
  split_work(_node, args) {
    const [why, done, parts] = [textArg(args, "why"), doneArg(args), partsArg(args)];
    return { end: { how: "split", why, done, parts }, args: { why, done, parts }, answer: "Done." };
  },
  give_back(_node, args) {
    const parts = partsArg(args);
    const done = doneArg(args);
    return { end: { how: "returned", parts, done }, args: { done, parts }, answer: "Done." };
  },
  let_through(node, _args, review) {
    const open = openTasks(node);
    if (open.length && review.acted && !review.warned) {
      review.warned = true;
      throw new Refusal(`Still open: ${open.map((task) => `${task.id}. ${task.title}`).join("; ")}. Set each with mark_task (done, cancelled, or blocked), or call send_back. If the answer has to go as it is, call let_through again: these tasks are then given as not finished.`);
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
 * @param {number | null} [input.most]  the most open tasks the agent has: what a call leaves beyond it goes back to the
 *   agent's parent; null for no limit
 * @param {{ acted: boolean, warned?: boolean, planless?: boolean, answers?: Set<string> }} input.review  kept over the calls of one review
 * @returns {{ ok: boolean, whole: boolean, args: object, answer: string, ops: object[], say: { kind: "help" | "ask" | "firm", line: string } | null, end: { how: string } | null }}
 *   `ok` false when the call has no effect and `answer` says why; `whole` false when that or a part of it had none, so
 *   that the planner has to read the answer
 */
export function decide({ node, tool, args: given, offered, most = null, review }) {
  const args = argsOf(given) ?? {};
  const nothing = { ok: false, whole: false, args, ops: [], say: null, end: null };
  if (!offered.includes(tool)) return { ...nothing, answer: `There is no tool ${tool} here. Your tools are: ${offered.join(", ")}.` };
  if (!argsOf(given)) return { ...nothing, answer: "The arguments are not valid JSON. Call the tool again." };
  try {
    const outcome = ACT[tool](node, args, review, most);
    const missed = notTaken(tool, args);
    return { ok: true, whole: !missed, args, ops: [], say: null, end: null, ...outcome, answer: missed ? `${outcome.answer} ${missed}` : outcome.answer };
  } catch (error) {
    if (error instanceof Refusal) return { ...nothing, answer: error.message };
    throw error;
  }
}
