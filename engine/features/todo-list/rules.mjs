// The todo-list rules, as plain functions: the plan a session's log records (the last whole list `todo_write`
// wrote, which a later turn does not clear), and the text read_plans returns. Ported from
// web/runtime/swarm-state.mjs (`planText`) and web/runtime/cordis/swarm-tools.mjs (`read_plans`).

/** The statuses DeepSeek Harness's todo_write accepts (`packages/todo/tool-todo/src/index.ts` `STATUSES`). */
export const STATUSES = ["pending", "in_progress", "completed"];

/** How each status is shown in a plan. From web/runtime/swarm-state.mjs `planText`. */
const MARKS = { pending: "[ ]", in_progress: "[~]", completed: "[x]" };

/** What read_plans returns when no agent has a plan. From web/runtime/cordis/swarm-tools.mjs. */
export const NO_PLANS_TEXT = "No agent has a plan.";

/**
 * What read_plans returns for one agent without a plan. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name
 * @returns {string}
 */
export function noPlanText(name) {
  return `${name} has no plan.`;
}

/**
 * The plan after one session event: a `todo/write` replaces it whole; every other event leaves it. Unlike
 * DeepSeek Harness's own `todos` projection, a new turn does not clear it, so the others read the last plan an
 * agent set.
 * @param {{ content: string, status: string }[] | null} state
 * @param {{ type: string, data?: any }} event
 * @returns {{ content: string, status: string }[] | null}
 */
export function foldTodos(state, event) {
  if (event?.type !== "todo/write" || !Array.isArray(event.data?.todos)) return state;
  return event.data.todos.map((todo) => ({ content: String(todo.content), status: String(todo.status) }));
}

/**
 * One agent's plan as text, or null when it has none. From web/runtime/swarm-state.mjs `planText`.
 * @param {string} name
 * @param {{ content: string, status: string }[] | null} todos
 * @returns {string | null}
 */
export function planText(name, todos) {
  if (!todos?.length) return null;
  return `${name}:\n${todos.map((todo) => `${MARKS[todo.status] ?? "[ ]"} ${todo.content}`).join("\n")}`;
}

/**
 * read_plans' result: each agent's plan that has one, or a sentence saying there is none.
 * @param {{ name: string, todos: { content: string, status: string }[] | null }[]} plans
 * @param {string} [asked]  the agent named in the call, when one was
 * @returns {string}
 */
export function plansText(plans, asked) {
  const texts = plans.map((plan) => planText(plan.name, plan.todos)).filter(Boolean);
  if (texts.length) return texts.join("\n\n");
  return asked ? noPlanText(asked) : NO_PLANS_TEXT;
}
