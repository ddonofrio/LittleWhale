// What the plan section of a run shows, as plain values: from the plan tree of a harness node (GET /api/runs/<id>/plan)
// to the lines in sight, those that are folded, and the agents under the task each was launched for. No DOM and no
// text of a page's own making besides the labels here; run-plan.js draws it, in the journal and in a chat.

/** The key of a harness node's own agent in its plan tree; a subagent's is its session. */
export const LEAD = "root";
/** The agents of one task listed without asking, the newest, and how many more a click lists. */
export const NEWEST = 3;
export const PAGE = 50;
/** Characters of a goal the line that stays in sight has room for, in a narrow journal: a longer one is cut there. */
const GOAL_IN_SIGHT = 80;
/** How many records of what the planners did are kept of a harness node, the newest, by the server and by the page. */
export const RECORDS_KEPT = 600;
/** Agents at work on one task that open by themselves; more than these stay folded. */
const OPEN_AT_WORK = 3;

const TASK_WORDS = { pending: "To do", current: "Now", done: "Done", blocked: "Blocked", cancelled: "Cancelled", unfinished: "Not finished" };
const AGENT_WORDS = { working: "Working", delivered: "Done", split: "Stopped, to be split", stopped: "Stopped" };

/**
 * The plans held, by harness node, with what the server answered: an answer about the plan held brings the agents that
 * changed and the records of what the planners did since, any other brings a plan whole.
 * @param {Record<string, { id: string, changes: number, agents: Map<string, object>, seen: number, records: object[] }>} held
 * @param {Record<string, { id: string, changes: number, agents: object[], seen: number, records: object[] }>} answered
 * @returns {{ plans: Record<string, { id: string, changes: number, agents: Map<string, object>, seen: number, records: object[] }>, changed: boolean, acted: boolean }}
 *   `changed`: a plan did; `acted`: there are new records
 */
export function mergePlans(held, answered) {
  const plans = {};
  let changed = Object.keys(held).some((node) => !answered[node]);
  let acted = changed;
  for (const [node, { id, changes, agents, seen, records }] of Object.entries(answered)) {
    const same = held[node]?.id === id ? held[node] : null;
    changed ||= !same || agents.length > 0;
    acted ||= !same || records.length > 0;
    plans[node] = {
      id,
      changes,
      agents: same && !agents.length ? same.agents : new Map([...(same?.agents ?? []), ...agents.map((agent) => [agent.agent, agent])]),
      seen,
      records: records.length ? [...(same?.records ?? []), ...records].slice(-RECORDS_KEPT) : (same?.records ?? []),
    };
  }
  return { plans, changed, acted };
}

/** The agents of a plan by whom they were launched by and for which task: `<agent>/<task>`, or `<agent>/` for none. */
function launchedFor(agents) {
  const by = new Map();
  for (const agent of agents.values()) {
    if (agent.agent === LEAD) continue;
    // One launched by an agent without a planner is shown with the lead's.
    const parent = agents.has(agent.parent) ? agent.parent : LEAD;
    const serves = agent.serves?.agent === parent && agents.get(parent)?.tasks.some((task) => task.id === agent.serves.task) ? agent.serves.task : "";
    const key = `${parent}/${serves}`;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(agent);
  }
  return by;
}

const isOpenTask = (task) => task.status === "current" || task.status === "pending";

/**
 * The plan of one agent as it is shown, or null when there is nothing to show.
 * @param {{ agents: Map<string, object> } | undefined} plan  the harness node's plan
 * @param {string} key  the agent: `LEAD`, or a subagent's session
 * @param {{ active: boolean, over: boolean, opened: Map<string, boolean>, more: Map<string, number> }} view
 *   `active`: the harness node is at work; `over`: its run has ended; `opened`: what the user opened (true) or folded
 *   (false), by key; `more`: how many more agents of a list they asked for, by key
 * @returns {object | null}  `{ key, agent, goal, now, count, open, items }`; `items` only when open, each of a `kind`:
 *   `goal` (one cut in the line in sight), `task`, `others` (agents launched for no task), or `left`; agents are rows of kind `agent` like the plan itself,
 *   with a `name`, among `more` and `less`, which list more or fewer of them
 */
export function planOutline(plan, key, { active, over, opened, more }) {
  const agents = plan?.agents;
  const root = agents?.get(key);
  if (!root) return null;
  const launched = launchedFor(agents);
  const has = (agent) => Boolean(agent.goal || agent.tasks.length || agent.left.length);
  const some = key === LEAD ? [...agents.values()].some(has) : has(root) || [...launched.keys()].some((each) => each.startsWith(`${key}/`));
  if (!some) return null;

  const working = (agent) => !agent.closed && active;
  /** Whether what an agent has open will not be done by it. The lead takes its plan up again when the user writes. */
  const ended = (agent) => over || (agent.agent === LEAD ? agent.closed === "delivered" : !working(agent));

  /** An agent's current task, or what it left undone. */
  function nowOf(agent) {
    const task = agent.tasks.find((item) => item.status === "current") ?? agent.tasks.find(isOpenTask);
    if (!task) return "";
    return `${ended(agent) ? "Not finished" : working(agent) ? "Now" : "Current task"}: ${task.title}`;
  }

  const parentName = (agent) => (agent.agent === LEAD ? null : (agents.get(agent.parent)?.name ?? "its parent"));

  /** "3 of 9 done · 1 blocked · 2 waiting for you". */
  function countOf(agent) {
    const of = (status) => agent.tasks.filter((task) => task.status === status).length;
    const total = agent.tasks.length - of("cancelled");
    const parent = parentName(agent);
    return [
      total ? `${of("done")} of ${total} done` : "",
      of("blocked") ? `${of("blocked")} blocked` : "",
      agent.left.length ? `${agent.left.length} ${parent ? `left for ${parent}` : "waiting for you"}` : "",
    ].filter(Boolean).join(" · ");
  }

  /** What an agent's plan lists: its tasks, each with its agents, the agents launched for none, and what it left. */
  function itemsOf(agent) {
    const items = agent.tasks.map((task) => {
      const state = isOpenTask(task) && ended(agent) ? "unfinished" : task.status;
      const id = `${agent.agent}/${task.id}`;
      return { kind: "task", key: `task:${id}`, title: `${task.id}. ${task.title}`, state, word: TASK_WORDS[state], outcome: task.outcome, agents: rowsOf(id, task.status === "current") };
    });
    const others = rowsOf(`${agent.agent}/`, !agent.tasks.length);
    if (others.length) items.push({ kind: "others", key: `others:${agent.agent}`, title: "Launched for no task", agents: others });
    const parent = parentName(agent);
    if (agent.left.length) items.push({ kind: "left", key: `left:${agent.agent}`, title: parent ? `Left for ${parent}` : "Waiting for you", items: agent.left });
    return items;
  }

  /**
   * The agents launched for a task, in the order they were launched: the newest ones, those the user opened, and what
   * lists the rest. Those of a task that has ended are one line when they are many.
   */
  function rowsOf(id, current) {
    const all = launched.get(id) ?? [];
    const userOpened = (agent) => opened.get(`agent:${agent.agent}`) === true;
    const asked = more.get(`more:${id}`) ?? 0;
    const listed = (current || all.length <= NEWEST || all.slice(-NEWEST).some(userOpened) ? NEWEST : 0) + asked;
    const rows = all.filter((agent, index) => index >= all.length - listed || userOpened(agent));
    const crowded = all.filter(working).length > OPEN_AT_WORK;
    const result = rows.map((agent) => {
      const isOpen = opened.get(`agent:${agent.agent}`) ?? (working(agent) && !crowded);
      const state = agent.closed ?? (working(agent) ? "working" : "stopped");
      return { kind: "agent", key: `agent:${agent.agent}`, name: agent.name, state, word: AGENT_WORDS[state], goal: agent.goal || agent.asked, now: nowOf(agent), count: countOf(agent), open: isOpen, items: isOpen ? itemsOf(agent) : [] };
    });
    const hidden = all.filter((agent) => !rows.includes(agent));
    if (hidden.length) {
      const page = Math.min(PAGE, hidden.length);
      const atWork = hidden.filter(working).length;
      const label = `Show ${page < hidden.length ? `${page} of ` : ""}${hidden.length} ${rows.length ? "earlier " : ""}agent${hidden.length === 1 ? "" : "s"}${atWork ? ` (${atWork} working)` : ""}`;
      result.unshift({ kind: "more", key: `more:${id}`, label, asks: asked + page });
    }
    if (asked) result.push({ kind: "less", key: `less:${id}`, label: "Show fewer agents", of: `more:${id}` });
    return result;
  }

  const isOpen = opened.get(`plan:${key}`) ?? false;
  const whole = root.goal.length > GOAL_IN_SIGHT ? [{ kind: "goal", key: `goal:${key}`, text: root.goal }] : [];
  return { key: `plan:${key}`, agent: key, goal: root.goal || (key === LEAD ? "No goal yet" : root.asked), now: nowOf(root), count: countOf(root), open: isOpen, items: isOpen ? [...whole, ...itemsOf(root)] : [] };
}
