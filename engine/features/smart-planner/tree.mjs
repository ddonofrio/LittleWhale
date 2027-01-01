// The plan tree: one for a whole run, shared by the planners of all its agents. Each agent has a node: what it was
// asked, its goal and ordered tasks, what it leaves for its parent, its planner's notes, and the parent's task it
// serves. Every change is an operation, a plain object; `applyOp` folds one into the tree, both live and when a
// restarted node reads the root session's log again. Pure functions over plain values; they write no text for a model.

/** What a task can be. `blocked`: it cannot go on without the agent's parent, to whom it was left. */
export const STATUSES = ["pending", "current", "done", "cancelled", "blocked"];

/** The statuses of a task the agent can still work on. */
const OPEN = new Set(["pending", "current"]);

/** Notes a planner keeps: the newest ones. Older ones have served, and a planner's prompt has to stay small. */
export const MAX_NOTES = 12;

/**
 * @typedef {object} Task
 * @property {number} id  its number in the agent's plan, never reused
 * @property {string} title
 * @property {string} detail
 * @property {"pending" | "current" | "done" | "cancelled" | "blocked"} status
 * @property {string} outcome  what came out of it, or why it was cancelled or left
 * @property {number | null} startedAt  when it became current, in epoch milliseconds
 * @property {number} calls  the agent's tool calls on it, known once it ended
 */

/**
 * @typedef {object} PlanNode
 * @property {string} agent  the node's key (`agentKey`)
 * @property {string} name  the agent's name in the run
 * @property {string | null} parent  the key of the agent that launched it
 * @property {{ agent: string, task: number } | null} serves  the parent's task it was launched for
 * @property {string[]} requests  what it was asked, in order: its brief, or the user's messages
 * @property {string} goal
 * @property {Task[]} tasks
 * @property {{ id: number, text: string, title?: string }[]} pending  what it leaves for its parent and has not given
 *   yet; `title`: of a task of its plan that went back because it had too many (`return`)
 * @property {string[]} notes
 * @property {number} compactions  how often the context of a launched agent was compacted, over its whole life
 * @property {{ minutes: number | null }} review  after how many minutes its planner looks again, null before it has looked
 * @property {number} plannedAt  when its open tasks were last written, 0 before
 * @property {number} deliveredAt  when it last delivered, 0 before
 * @property {"delivered" | "split" | "stopped" | null} closed
 */

/** The tree before anything happened. */
export const emptyTree = () => ({ agents: {} });

/** An agent's node before anything happened to it. */
const emptyNode = ({ agent, name, parent = null, serves = null }) => ({
  agent, name, parent, serves, requests: [], goal: "", tasks: [], pending: [], notes: [], compactions: 0, review: { minutes: null }, plannedAt: 0, deliveredAt: 0, closed: null,
});

/** The tasks an agent can still work on. */
export const openTasks = (node) => (node?.tasks ?? []).filter((task) => OPEN.has(task.status));

/** The task an agent is on, or null. */
export const currentTask = (node) => (node?.tasks ?? []).find((task) => task.status === "current") ?? null;

/** Whether an agent's plan covers the work it does now: a goal and tasks, written after its last delivery. */
export const isPlanned = (node) => Boolean(node?.goal) && node.tasks.length > 0 && node.plannedAt > node.deliveredAt;

/** The tasks that went back to the parent since the last delivery, because the agent had too many. */
export const returnedTasks = (node) => (node?.pending ?? []).filter((item) => item.title !== undefined);

/** What the agent itself left for its parent since the last delivery. */
export const leftItems = (node) => (node?.pending ?? []).filter((item) => item.title === undefined);

/** A text as it is compared with another: without its case, and its whitespace joined. */
const plain = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * What the agent left since its last delivery that says the same as a text, but for case and spacing, or null.
 * @param {PlanNode | null} node
 * @param {string} text
 * @returns {{ id: number, text: string } | null}
 */
export const leftAlready = (node, text) => leftItems(node).find((item) => plain(item.text) === plain(text)) ?? null;

/**
 * The open tasks an agent has beyond a number: it keeps the first ones, and the one it is on wherever that stands.
 * @param {PlanNode} node
 * @param {number | null} most  null for no limit
 * @returns {Task[]}
 */
export function tasksBeyond(node, most) {
  const open = openTasks(node);
  if (most === null || open.length <= most) return [];
  const current = currentTask(node);
  const kept = new Set([current, ...open.filter((task) => task !== current)].slice(0, most));
  return open.filter((task) => !kept.has(task));
}

/** The tasks left for the parent since the last delivery. */
export const leftTasks = (node) => (node?.tasks ?? []).filter((task) => task.status === "blocked" && !task.given);

const sameTitle = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The tasks with one of them current whenever any is open: the first open one, unless one already is. */
function withCurrent(tasks, at) {
  if (tasks.some((task) => task.status === "current")) return tasks;
  const next = tasks.findIndex((task) => task.status === "pending");
  return next < 0 ? tasks : tasks.map((task, index) => (index === next ? { ...task, status: "current", startedAt: at } : task));
}

/** New tasks numbered after the ones there are. */
function numbered(items, tasks) {
  let id = Math.max(0, ...tasks.map((task) => task.id));
  return items.map((item) => ({ id: (id += 1), title: item.title.trim(), detail: (item.detail ?? "").trim(), status: "pending", outcome: "", startedAt: null, calls: 0 }));
}

/** The items for the parent with more after them, numbered on. */
const withItems = (pending, items) => {
  const last = Math.max(0, ...pending.map((item) => item.id));
  return [...pending, ...items.map((item, index) => ({ id: last + index + 1, ...item }))];
};

/** Each operation: `(node, op) => node`. */
const OPS = {
  /** What the agent was asked: its brief, or a message of the user. Asked again, an agent that had ended goes on. */
  request: (node, op) => ({ ...node, requests: [...node.requests, op.text], closed: null }),
  goal: (node, op) => ({ ...node, goal: op.goal.trim() }),
  /**
   * The open tasks, all of them, in order; the first is the current one. Ended tasks stay as they are. A task given
   * again under its title keeps its number and, when it is still the current one, its time. `finished`: what the agent
   * had finished that the plan did not show, each with its outcome.
   */
  tasks(node, op) {
    const finished = op.finished ?? [];
    const unknown = finished.filter((item) => !node.tasks.some((task) => sameTitle(task.title, item.title)));
    const all = [...node.tasks, ...numbered(unknown, node.tasks)].map((task) => {
      const item = OPEN.has(task.status) && finished.find((one) => sameTitle(one.title, task.title));
      return item ? { ...task, status: "done", outcome: (item.outcome ?? "").trim() } : task;
    });
    const ended = all.filter((task) => !OPEN.has(task.status));
    const open = all.filter((task) => OPEN.has(task.status));
    const fresh = numbered(op.tasks, all);
    const next = op.tasks.map((item, index) => {
      const known = open.find((task) => sameTitle(task.title, item.title));
      if (!known) return { ...fresh[index], status: "pending" };
      const stays = index === 0 && known.status === "current";
      return { ...known, title: item.title.trim(), detail: (item.detail ?? known.detail).trim(), status: stays ? "current" : "pending", startedAt: stays ? known.startedAt : null };
    });
    return { ...node, tasks: withCurrent([...ended, ...next], op.at), plannedAt: op.at };
  },
  /** More tasks, before an open one (`before`, its number) or at the end. */
  add(node, op) {
    const added = numbered(op.tasks, node.tasks);
    const at = node.tasks.findIndex((task) => task.id === op.before && OPEN.has(task.status));
    const tasks = at < 0 ? [...node.tasks, ...added] : [...node.tasks.slice(0, at), ...added, ...node.tasks.slice(at)];
    const wasCurrent = at >= 0 && node.tasks[at].status === "current";
    // Tasks put before the current one come first: it waits for them.
    const ready = wasCurrent ? tasks.map((task) => (task.id === op.before ? { ...task, status: "pending", startedAt: null } : task)) : tasks;
    return { ...node, tasks: withCurrent(ready, op.at), plannedAt: op.at };
  },
  /** A task's new status, with what came out of it; the next open task becomes the current one. */
  mark(node, op) {
    const tasks = node.tasks.map((task) => {
      if (task.id === op.task) {
        if (op.status === "current") return { ...task, status: "current", startedAt: task.status === "current" ? task.startedAt : op.at, outcome: "" };
        return { ...task, status: op.status, outcome: (op.outcome ?? "").trim(), ...(op.calls === undefined ? {} : { calls: op.calls }) };
      }
      return op.status === "current" && task.status === "current" ? { ...task, status: "pending", startedAt: null } : task;
    });
    return { ...node, tasks: withCurrent(tasks, op.at) };
  },
  /** A task as it now reads. */
  change: (node, op) => ({ ...node, tasks: node.tasks.map((task) => (task.id === op.task ? { ...task, title: op.title.trim(), detail: (op.detail ?? "").trim() } : task)) }),
  leave: (node, op) => ({ ...node, pending: withItems(node.pending, [{ text: op.text.trim() }]) }),
  /** Open tasks that go back to the parent, each `{ id, title, text }`: they leave the plan and are its to give out. */
  return: (node, op) => ({ ...node, tasks: node.tasks.filter((task) => !op.tasks.some((back) => back.id === task.id)), pending: withItems(node.pending, op.tasks.map(({ title, text }) => ({ title, text }))) }),
  note: (node, op) => ({ ...node, notes: [...node.notes, op.text.trim()].slice(-MAX_NOTES) }),
  compacted: (node) => ({ ...node, compactions: node.compactions + 1 }),
  review: (node, op) => ({ ...node, review: { minutes: op.minutes } }),
  /** The agent delivered: what it left has been given to its parent. */
  delivered: (node, op) => ({ ...node, deliveredAt: op.at, closed: "delivered", pending: [], tasks: node.tasks.map((task) => (task.status === "blocked" ? { ...task, given: true } : task)) }),
  /** The agent ended without delivering: `split`, its work is to be launched again in parts, or `stopped`. */
  ended: (node, op) => ({ ...node, closed: op.how }),
};

/** The operations' names. */
export const OP_NAMES = ["open", ...Object.keys(OPS)];

/**
 * The tree after an operation. One that names no known agent, or that this module does not know, changes nothing.
 * @param {{ agents: Record<string, PlanNode> }} tree
 * @param {{ op: string, agent: string, at: number }} op  with the operation's own fields
 * @returns {{ agents: Record<string, PlanNode> }}
 */
export function applyOp(tree, op) {
  if (op.op === "open") return tree.agents[op.agent] ? tree : { agents: { ...tree.agents, [op.agent]: emptyNode(op) } };
  const node = tree.agents[op.agent];
  if (!node || !Object.hasOwn(OPS, op.op)) return tree;
  return { agents: { ...tree.agents, [op.agent]: OPS[op.op](node, op) } };
}

/**
 * The agents launched for a task of an agent, in the order they were launched.
 * @param {{ agents: Record<string, PlanNode> }} tree
 * @param {string} agent
 * @param {number} task
 * @returns {PlanNode[]}
 */
export const servants = (tree, agent, task) => Object.values(tree.agents).filter((node) => node.serves?.agent === agent && node.serves.task === task);

/**
 * An agent's tasks as a todo list has them, so that what draws a plan draws this one.
 * @param {PlanNode} node
 * @returns {{ content: string, status: "pending" | "in_progress" | "completed" }[]}
 */
export function todosOf(node) {
  const status = { pending: "pending", current: "in_progress" };
  const word = { cancelled: "cancelled", blocked: "left for its parent" };
  return node.tasks.map((task) => ({ content: `${task.id}. ${task.title}${word[task.status] ? ` (${word[task.status]})` : ""}`, status: status[task.status] ?? "completed" }));
}
