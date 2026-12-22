// What a planner reads: its instructions, one job for each kind of review; its tools; and the review itself, built
// afresh each time from the plan tree and the agent's chat. A planner runs on the same small model as its agent, so
// each review has one job, says what the role is, and is short. Pure functions and data; planner.mjs sends them.
import { leftItems, returnedTasks, servants } from "./tree.mjs";
import { minutesOf, oneLine, timesText } from "./rules.mjs";

/** Who gave the agent its work, as its planner names it. */
export function parentOf(node, tree) {
  if (node.parent === null) return "the user";
  const name = tree.agents[node.parent]?.name;
  return name ? `${name}, the agent that launched it` : "the agent that launched it";
}

/** The start of every planner's system prompt: who it is, and what it trusts. What its agent can do comes after it. */
const ROLE = `You are the planner of one agent, {{name}}. The agent does the work and thinks only about the task in front of it. You hold the rest: what the work is for, its tasks, and how far it is. Its work comes from {{parent}}.

You read what it was asked, its chat, and its plan, and you act by calling your tools. The agent reads only what your tools send it.

You believe what the agent says it did: checking the work belongs to the work, not to you. But it can only have seen or done what its tools allow, or what an agent it launched told it. What you ask of it must be something its tools can do.`;

/** The job of a review while the agent works. */
const STEP = `# Your job now: keep the plan true to the work

1. **Goal.** Write it with set_goal as soon as you can tell what is wanted. Keep each thing that was asked for, in the words it was asked in. Write it again when something new changes it.
2. **Tasks.** Then write all the work left with write_tasks, in order, from what the agent goes on with now. What its chat shows finished before you came goes in finished.
   - A task changes something or finds something out, and one can see its result. What the agent has to tell whoever gave it the work, in its answer or as open questions, is no task: it does that by itself.
   - A task takes 5 to 30 tool calls, or one launch of another agent. Make several of a bigger one.
   - You know only what the chat shows. What nobody has seen yet is for the task to find out: write the question, not your guess.
3. **Progress.** When the chat shows a task finished, or no longer needed, and the agent did not report it, use mark_task. When new work appears, use add_tasks.
4. **Direction.** Compare its last actions with its current task. Each message costs the agent a step, so use message_agent only for what it lacks and needs now: help when it is on its task and stuck, ask when it may have left it, firm when it clearly has. Of a tool, say no more than its line above says. What the agent found out can also be a reason to change the plan.
5. End with finish_review. A plan that is still right needs nothing else, and that is a good review.`;

/** The job of the review of an agent that wants to deliver; what it says of the plan is `PLAN` or, without one, `NO_PLAN`. */
const DELIVERY = `# Your job now: may the agent deliver?

The last message of its chat is its answer to {{parent}}. Compare it with {{against}}.

- {{Parent}} reads that message and nothing before it. When it points to another place ("see above", "in task_done") or lacks what was asked for, call send_back: the agent has to write its answer whole.
- It reports something its tools could not have shown it: call send_back. The agent has to say plainly that it could not see or do it, and leave it for whoever gave it the work with its tool leave_pending.
- Work it can still do is left: call send_back and say what is missing and where to go on. {{plan}}
- It asks {{parent}} something and can go on without the answer: call send_back. {{Parent}} reads it only when the work ends, so the agent decides what it can, leaves the question with its tool leave_pending, and does the rest.
- Nothing is left that it can do: call let_through.
- It only answered {{parent}}, or greeted back: call let_through{{open}}.`;

/** What the job of a delivery says of the plan. */
const PLAN = {
  against: "what it was asked and with its plan",
  plan: `Add work the plan lacks with add_tasks first.
- A task is finished in the chat but still open in the plan: call mark_task.
- A task cannot go on without {{parent}}: mark it blocked, with what is missing. It does not hold up the other tasks.`,
  open: "; its open tasks stay open",
};

/** The same when the answer comes before there is a plan: one is written only for work that goes on. */
const NO_PLAN = {
  against: "what it was asked. It has no plan yet, and needs one only if work is left",
  plan: "In the same answer write the goal with set_goal, and with write_tasks what is finished and what is left.",
  open: "",
};

/** The job of the review of a task the agent asks to drop. */
const CANCEL = `# Your job now: may this task be dropped?

The agent asks to drop its current task. Accept when what it found shows that the goal no longer needs the task, or that it cannot be done. Refuse when it is confused, wants to skip work, or left its task for something else, and tell it how to go on.`;

/** The job of the review of a task the agent asks to change. */
const CHANGE = `# Your job now: may this task be changed?

The agent asks to change its current task. Accept when what it found shows that the changed task serves the goal better, and write the task as it now reads. Refuse when it is confused, wants to skip work, or left its task for something else, and tell it how to go on.`;

/** The job of the review after the agent's context was cut. */
const COMPACTION = `# Your job now: help the agent go on

The agent's context was just cleared to make room: it no longer remembers its chat. It is told by itself what the goal is, what is done, and what its current task is. Call orient with what is missing for it to go on with that task: what it had found out, the files and places it was working on, the step it had reached, and anything it was told and must keep to. Write it to the agent. Take it from the chat below; add nothing that is not there.`;

/** The job of the review of an agent whose context was compacted so often that its work goes back. */
const RETURN = `# Your job now: divide what is left

The work was too much for one agent's context. The agent stops here, and its work goes back to {{parent}}, to be given to several fresh agents. Call give_back with what is done and with what is left, divided.

- **How things stand now.** The plan, when there is one, was written at an earlier look, and the agent has worked since. Its open tasks are what you start from; the chat says how much of them is done. What the chat shows done is done, whatever the plan says of it.
- **Parts that stand alone.** A part is all that a fresh agent knows of this work. It starts from nothing, and "you" in a part is that new agent. So the part names the place, the files, and what was found out that it needs, and says what its result is.

Take it from the chat below; add nothing that is not there.`;

const JOBS = { step: STEP, delivery: DELIVERY, cancel: CANCEL, change: CHANGE, compaction: COMPACTION, return: RETURN };

/** The kinds of review. */
export const REVIEWS = Object.keys(JOBS);

const fill = (text, values) => text.replace(/\{\{(\w+)\}\}/g, (_match, key) => values[key]);

const clip = (text, chars) => (text.length > chars ? `${text.slice(0, chars)}…` : text);

/** Characters of what a tool does that a planner reads: the first sentences say it, the rest is how to call it. */
const TOOL_CHARS = 240;

/** The tool that launches agents, whose description lists them. */
const LAUNCH = "subagent";

/** The first sentences of a text that fit a tool's line, at least one. */
function firstSentences(text) {
  const [first, ...rest] = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?]) (?=\S)/);
  let line = first;
  for (const sentence of rest) {
    if (line.length + 1 + sentence.length > TOOL_CHARS) break;
    line += ` ${sentence}`;
  }
  return clip(line, TOOL_CHARS);
}

/**
 * What an agent can do, a line for each tool from the tool's own description, and under the one that launches agents a
 * line for each agent it launches.
 * @param {{ name: string, description?: string }[]} tools
 * @returns {string}
 */
export function toolLines(tools) {
  return tools
    .flatMap(({ name, description = "" }) => {
      const paragraphs = description.trim().split(/\n\s*\n/);
      const agents = name === LAUNCH ? description.split("\n").filter((line) => /^- [^:]+: /.test(line)).map((line) => `  - ${firstSentences(line.slice(2))}`) : [];
      return [`- ${name}: ${firstSentences(paragraphs[0])}`, ...agents];
    })
    .join("\n");
}

/**
 * A planner's system prompt for a kind of review. All of it but the job stays the same while the agent lives, so that
 * the provider's cache keeps it.
 * @param {keyof typeof JOBS} kind
 * @param {{ name: string, parent: string, tools: { name: string, description?: string }[], place: string, planless?: boolean }} input
 *   the agent's name, who gave it the work, the tools it works with, what it is told about where it works, and whether
 *   there is no plan for the work yet
 * @returns {string}
 */
export function systemText(kind, { name, parent, tools, place, planless = false }) {
  const job = fill(JOBS[kind], { ...(planless ? NO_PLAN : PLAN), parent: "{{parent}}", Parent: "{{Parent}}" });
  return [
    fill(ROLE, { name, parent }),
    `# Its tools\n\n${toolLines(tools) || "none"}`,
    ...(place ? [`# Where it works, as the agent is told\n\n${place}`] : []),
    fill(job, { parent, Parent: parent.charAt(0).toUpperCase() + parent.slice(1) }),
  ].join("\n\n");
}

/** How an agent launched for a task ended, as its parent's plan shows it. */
const ENDED = { delivered: "delivered", split: "stopped, its work has to be split", stopped: "stopped" };

/** One task as a planner reads it. */
function taskLine(task, { tree, node, calls, now }) {
  const about = { pending: "open", current: `current, ${calls} calls, ${minutesOf(now - (task.startedAt ?? now))} minutes`, done: "done", cancelled: "cancelled", blocked: "blocked" }[task.status];
  const ended = !["pending", "current"].includes(task.status);
  const rest = ended ? task.outcome && ` -> ${oneLine(task.outcome)}` : task.detail && `: ${task.detail}`;
  const helpers = ended ? [] : servants(tree, node.agent, task.id).map((helper) => `${helper.name} ${ENDED[helper.closed] ?? "working"}`);
  return `${task.id}. [${about}] ${task.title}${rest || ""}${helpers.length ? `\n   Launched for it: ${helpers.join("; ")}` : ""}`;
}

/** The plan as its planner reads it. */
function planText({ tree, node, calls, now, returnsAt }) {
  const lines = [`Goal: ${node.goal || "none yet"}`];
  if (node.tasks.length) lines.push("Tasks:", ...node.tasks.map((task) => taskLine(task, { tree, node, calls, now })));
  else lines.push("Tasks: none yet");
  const left = leftItems(node).map((item) => `- ${item.text}`);
  if (left.length) lines.push("Left for whoever gave it the work:", ...left);
  const back = returnedTasks(node).map((item) => `- ${item.title}`);
  if (back.length) lines.push("Went back to whoever launched it, for fresh agents. Not this agent's work any more, and not missing from its answer:", ...back);
  if (node.notes.length) lines.push("Your notes:", ...node.notes.map((note) => `- ${note}`));
  if (returnsAt && node.compactions && node.compactions < returnsAt) lines.push(`Its context has been compacted ${timesText(node.compactions)}, which shows very big work. At ${returnsAt} compactions it is stopped, and its work goes back to whoever launched it, to be split.`);
  return lines.join("\n");
}

/** What the agent was asked, newest last; when it is too long, the first request and the newest are kept. */
export function requestsText(requests, chars) {
  if (requests.length <= 1) return clip(requests[0] ?? "", chars);
  const first = clip(requests[0], Math.floor(chars / 2));
  const kept = [];
  let room = chars - first.length;
  for (const text of requests.slice(1).reverse()) {
    if (room <= 0) break;
    kept.unshift(clip(text, room));
    room -= text.length;
  }
  const missing = requests.length - 1 - kept.length;
  return [first, ...(missing ? [`(${missing} more messages)`] : []), ...kept].join("\n\nThen: ");
}

/**
 * What the planner reads around the agent's chat, as `{ before, after }`: what the work is part of and what was asked;
 * then the plan and what happened. The chat goes between, so that what the job needs most is read last.
 * @param {{ tree: object, node: import("./tree.mjs").PlanNode, calls: number, now: number, happened: string, requestChars: number, returnsAt?: number | null }} input
 *   `calls`: the agent's calls on its current task; `returnsAt`: the compactions at which its work goes back, or null
 * @returns {{ before: string, after: string }}
 */
export function reviewText({ tree, node, calls, now, happened, requestChars, returnsAt = null }) {
  const before = [];
  const parent = node.serves ? tree.agents[node.serves.agent] : null;
  const served = parent?.tasks.find((task) => task.id === node.serves.task);
  if (parent?.goal) before.push(`# What its work is part of\n\nGoal of ${parent.name}: ${parent.goal}${served ? `\nThe task it helps with: ${served.title}` : ""}`);
  before.push(`# What it was asked\n\n${requestsText(node.requests, requestChars)}`);
  return { before: before.join("\n\n"), after: `# Its plan\n\n${planText({ tree, node, calls, now, returnsAt })}\n\n# What happened\n\n${happened}` };
}

/**
 * The agent's chat as a section of the review.
 * @param {string[]} texts  its messages, in order
 * @param {number} dropped  how many older ones were left out
 * @returns {string}
 */
export function chatText(texts, dropped) {
  const head = dropped ? `(Its ${dropped} oldest messages are left out; the plan below says what came of them.)\n\n` : "";
  return `# Its chat\n\n${head}${texts.join("\n") || "(empty)"}`;
}

/** What happened, for a review of a step: why the planner is called now. */
export const HAPPENED = {
  start: ({ minutes, calls }) => `The agent has worked ${minutes} minutes and made ${calls} tool calls on this without you, and there is no plan for it yet. Write the goal, what it has finished, and the work left.`,
  minutes: ({ minutes }) => `${minutes} minutes passed since you last looked.`,
  message: () => "The user wrote to the agent. See whether the goal or the tasks change.",
  large: ({ taskCalls }) => `The agent has made ${taskCalls} tool calls on its current task. That is a lot for one task.`,
  corrected: ({ corrections }) => `You have corrected this agent ${corrections} times. An agent that keeps losing its way usually has too much on its hands.`,
};

/** Added to what happened when the work may be too large: what to do, for an agent with a parent and for one without. */
export const SPLIT_ASKED = {
  child: "Decide whether its work is too much for one agent. If it is, call split_work. If it is close to its end, or was only slow, go on.",
  root: "If what is left of its current task is still large, write it again as several small tasks with write_tasks.",
};

/**
 * What happened, for a review of a delivery. `again`: how often it tried since a task last ended; `warned`: that it was
 * told, after a compaction, to give back what it cannot finish.
 */
export function deliveryHappened({ open, worked, acted, again, warned = false }) {
  if (!acted && (open || !worked)) return `The agent wrote an answer without calling any tool, ${open ? `with ${open} tasks open` : "before it did any work"}.`;
  return `The agent wants to deliver${open ? ` with ${open} tasks open` : ""}.${again > 1 ? ` It is its try number ${again} since a task last ended.` : ""}${warned ? " After its context was compacted it was told that it may give back what it cannot finish, to be split. When its answer does that, let it through: what is open is given as not finished." : ""}`;
}

/** What happened, for a request about the current task. */
export const requestHappened = {
  cancel: ({ reason }) => `The agent asks to drop its current task. Its reason: ${reason}`,
  change: ({ change, reason }) => `The agent asks to change its current task to: ${change}\nIts reason: ${reason}`,
};

/** What happened, after the agent's context was cut. */
export const COMPACTION_HAPPENED = "The agent's context was cleared. It goes on as soon as you called orient.";

/** Added to it for an agent whose compactions are counted. */
export const COMPACTION_SPLIT = "If what is left is too much for it, call split_work instead.";

/** What happened, when the agent's context was compacted so often that its work goes back. */
export const returnHappened = (compactions) => `The agent's context was compacted ${timesText(compactions)} and it has not finished, so it is stopped.`;

const string = (description) => ({ type: "string", description });

/** What a task leaves. One that leaves only the answer is not taken: a task that names it says so itself. */
export const RESULTS = ["change", "finding", "answer"];

const TASKS = (description) => ({
  type: "array",
  description,
  items: {
    type: "object",
    properties: { title: string("The task in a few words, starting with a verb."), detail: string("What has to be done, on what, and what in the work itself shows that it is done."), result: { type: "string", enum: RESULTS, description: "change: something is made, changed, or started. finding: something is known that was not. answer: what was done or found is written up or told to whoever gave the agent the work." } },
    required: ["title", "detail", "result"],
  },
});
const FINISHED = {
  type: "array",
  description: "What the agent has finished that its plan does not show yet. An empty list when there is nothing.",
  items: { type: "object", properties: { title: string("What was done, in a few words, starting with a verb."), outcome: string("In one line, what came out of it.") }, required: ["title", "outcome"] },
};
/** What work that goes back holds. Whoever launched the agent reads it in place of the plan's finished tasks. */
const DONE = string("Everything the agent has finished, changed, and found out by now, and where it is, a line for each: what its plan shows as done, and what its chat shows since. Leave it empty when there is nothing.");
const PARTS = {
  type: "array",
  items: { type: "string" },
  description: "What is left now, as small pieces of work, each one for a separate agent that knows nothing of this chat. A part says where the work is, which files it is about, what is known that it needs, and what its result is.",
};
const TASK_NUMBER = { type: "integer", description: "The task's number in the plan." };

/** A planner's tools by name, each with the schema it is offered with. */
export const TOOLS = {
  set_goal: {
    description: "Write the goal: what has to be true when the whole work is finished, with each thing that was asked for. It replaces the goal there was.",
    properties: { goal: string("The goal.") },
  },
  write_tasks: {
    description: "Write all the work still to do as tasks, in order. They replace every open task; finished ones stay. The first becomes the agent's current task.",
    properties: { finished: FINISHED, tasks: TASKS("Every task still to do, the current one first.") },
  },
  add_tasks: {
    description: "Add tasks to the plan and leave the rest as it is.",
    properties: { tasks: TASKS("The new tasks, in order."), before: { type: "integer", description: "The number of the open task they go before. Leave it out to add them at the end." } },
    required: ["tasks"],
  },
  mark_task: {
    description: "Set where a task stands, when the plan does not show it yet.",
    properties: {
      task: TASK_NUMBER,
      status: { type: "string", enum: ["done", "cancelled", "blocked", "current"], description: "done: the result it names is there. cancelled: not needed any more. blocked: the result could not be had, and needs something from whoever gave the agent its work. current: the agent has to work on it now." },
      outcome: string("In one line: what came out of it, why it is not needed, or what is missing. Leave it empty for current."),
    },
  },
  message_agent: {
    description: "Write to the agent about its current task. Your line is put in a message that names the task and says what kind of message it is.",
    properties: {
      kind: { type: "string", enum: ["help", "ask", "firm"], description: "help: it is on its current task, and you see how it can get on. ask: you suspect that it left the task. firm: you are sure that it left it." },
      line: string("In one or two sentences: for help, what to try; for the others, what you saw it do."),
    },
  },
  finish_review: {
    description: "End this review. You look again by yourself, and later each time you find nothing to change.",
    properties: {
      after_minutes: { type: "integer", description: "After how many minutes to look again. Leave it out unless you know of something that will need you at that time." },
      note: string("What you want to remember at your next review, in one line. You remember nothing else. Leave it out when the plan says it all."),
    },
    required: [],
  },
  split_work: {
    description: "Stop this agent because its work is too much for one agent. Whoever launched it is told to launch the parts to fresh agents.",
    properties: { why: string("In one sentence, what made it too much."), done: DONE, parts: PARTS },
  },
  give_back: {
    description: "Give the agent's work back to whoever launched it, who launches the parts to fresh agents.",
    properties: { done: DONE, parts: PARTS },
  },
  let_through: { description: "Let the agent's answer go to whoever gave it the work.", properties: {} },
  send_back: {
    description: "Keep the agent working: its answer is not delivered.",
    properties: { message: string("To the agent: what is missing and where to go on, in one to three sentences.") },
  },
  accept: { description: "Drop the task. The agent goes on with the next one.", properties: {} },
  accept_change: {
    description: "Change the task. The agent goes on with it as you write it here.",
    properties: { title: string("The task in a few words, starting with a verb."), detail: string("What has to be done, on what, and what in the work itself shows that it is done.") },
  },
  refuse: { description: "Keep the task as it is.", properties: { why: string("To the agent: why the task stands and how to go on with it, in one or two sentences.") } },
  orient: {
    description: "Give the agent what it needs to go on.",
    properties: {
      needed: string("What it needs to go on with its current task: findings, files and places, the step it had reached."),
      keep: string("What it was told or decided and must keep to. Leave it out when there is nothing."),
    },
    required: ["needed"],
  },
};

/**
 * The tools of each kind of review, in the order they are offered. `split_work` is only for an agent with a parent, and
 * after a compaction only for one whose compactions are counted (`toolsOf`).
 */
const OFFERED = {
  step: ["set_goal", "write_tasks", "add_tasks", "mark_task", "message_agent", "split_work", "finish_review"],
  delivery: ["mark_task", "add_tasks", "let_through", "send_back", "split_work"],
  cancel: ["accept", "refuse"],
  change: ["accept_change", "refuse"],
  compaction: ["orient", "split_work"],
  return: ["give_back"],
};

/** The tools of the review of an answer that comes before there is a plan. */
const OFFERED_PLANLESS = ["set_goal", "write_tasks", "let_through", "send_back", "split_work"];

/** The tools whose call ends a review. */
export const ENDS = new Set(["finish_review", "let_through", "send_back", "split_work", "give_back", "accept", "accept_change", "refuse", "orient"]);

/**
 * The tools a review offers, as a model request lists them.
 * @param {string} kind
 * @param {{ child: boolean, planless?: boolean, counted?: boolean }} input  whether the agent was launched by another,
 *   whether there is no plan for the work yet, and whether its work goes back after some compactions
 * @returns {{ name: string, description: string, parameters: object }[]}
 */
export function toolsOf(kind, { child, planless = false, counted = child }) {
  return (kind === "delivery" && planless ? OFFERED_PLANLESS : OFFERED[kind])
    .filter((name) => name !== "split_work" || (kind === "compaction" ? counted : child))
    .map((name) => {
      const { description, properties, required = Object.keys(properties) } = TOOLS[name];
      return { name, description, parameters: { type: "object", properties, required, additionalProperties: false } };
    });
}

/** Sent in place of ending a review whose last calls a planner has not read the answers of: `why` says what it missed. */
export const READ_FIRST = (tool, why) => `Not done yet. ${why} Then call ${tool} again.`;

/** Sent when a planner answered without calling any tool. */
export const CALL_A_TOOL = (names) => `Only your tools have an effect. Answer by calling them: ${names.join(", ")}.`;
