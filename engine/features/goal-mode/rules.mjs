// The goal-mode feature's rules, as plain functions and texts: the client's `goal` command (DeepSeek Harness's
// `/goal` command, ported), what a finished goal round counts as (progress, a wait, or a stall), and what the
// engine does after it. Nothing here touches a session or the runtime: plugin.mjs applies them over DeepSeek
// Harness's goal service and round driver. Texts from DeepSeek Harness (MIT) and Kilo Code (MIT, commit 7c44bcc)
// keep their source in a comment.

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/goal-mode";

/** The goal tools themselves, which are not progress on the objective. */
export const GOAL_TOOLS = ["create_goal", "get_goal", "update_goal"];

/** The tools whose call arms a wait in this session: a schedule delivered to it. */
export const WAIT_TOOLS = ["schedule_create"];

/** The tools that arm a wait when they start a job in the background. */
export const BACKGROUND_TOOLS = ["bash", "pwsh", "terminal_send", "workflow"];

/**
 * The reason a goal is paused after rounds without progress (Kilo Code, packages/opencode/src/kilocode/session/
 * goal/runner.ts).
 */
export const STALL_TEXT = "No successful action or explicit completion report. Review the conversation before resuming.";

/**
 * Why ask_user_question is refused while a goal runs (Kilo Code, session/goal/instructions.ts).
 */
export const QUESTION_BLOCKED_TEXT = "The question tool is unavailable during active goal execution, including delegated work.";

/** The notice a client receives when a round only armed a wait. */
export const WAITING_TEXT = "The goal is waiting: its last round only scheduled a wait. The next round starts after the wait ends.";

/** DeepSeek Harness's usage line of `/goal` (packages/goal/command-goal/src/index.ts), as the command's actions. */
export const USAGE = "Usage: goal command with action show, create (objective), edit (objective), pause, resume, or clear.";

/**
 * Whether a tool call arms a wait: a schedule for this session, or a job started in the background.
 * @param {string} tool
 * @param {Record<string, unknown>} args
 * @returns {boolean}
 */
export function armsWait(tool, args) {
  if (WAIT_TOOLS.includes(tool)) return (args?.target ?? "this_session") === "this_session";
  return BACKGROUND_TOOLS.includes(tool) && args?.run_in_background === true;
}

/**
 * What a goal round's tool calls make of it: `progress` (a successful call that is neither a goal tool nor a wait),
 * `wait` (only waits were armed, and waits are on), or `stall` (nothing succeeded but the goal tools).
 * @param {{ tool: string, ok: boolean, wait: boolean }[]} calls
 * @param {{ waits: boolean }} options
 * @returns {"progress" | "wait" | "stall"}
 */
export function roundOutcome(calls, { waits }) {
  const done = calls.filter((call) => call.ok && !GOAL_TOOLS.includes(call.tool));
  if (waits && done.length && done.every((call) => call.wait)) return "wait";
  return done.length ? "progress" : "stall";
}

/**
 * The stall count after a round, and whether the goal is paused for it.
 * @param {number} stalls  rounds without progress before this one
 * @param {"progress" | "wait" | "stall"} outcome
 * @param {number | null} limit  goalStallRounds; null never pauses
 * @returns {{ stalls: number, pause: boolean }}
 */
export function afterRound(stalls, outcome, limit) {
  if (outcome !== "stall") return { stalls: 0, pause: false };
  const next = stalls + 1;
  return { stalls: next, pause: limit !== null && next >= limit };
}

/**
 * The commands that apply to a goal in its state (DeepSeek Harness's `commandHint`, as command actions).
 * @param {{ phase: string, activation: string }} goal
 * @returns {string}
 */
export function commandHint(goal) {
  if (goal.phase === "active") return goal.activation === "armed" ? "edit, pause, clear" : "edit, resume, clear";
  if (goal.phase === "complete") return "create, clear";
  return "edit, resume, clear";
}

/**
 * A goal as the command shows it (DeepSeek Harness's `renderGoal`).
 * @param {string} title
 * @param {{ phase: string, objective: string, roundsStarted: number, maxGoalRounds: number, activation: string, blockedReason?: { code: string, message: string } }} goal
 * @returns {string}
 */
export function renderGoal(title, goal) {
  const blocker = goal.phase === "blocked" && goal.blockedReason ? [`Blocker: ${goal.blockedReason.code}: ${goal.blockedReason.message}`] : [];
  return [
    title,
    `Status: ${goal.phase}`,
    ...blocker,
    `Objective: ${goal.objective}`,
    `Rounds: ${goal.roundsStarted}/${goal.maxGoalRounds}`,
    `Activation: ${goal.activation}`,
    "",
    `Commands: ${commandHint(goal)}`,
  ].join("\n");
}

/**
 * The plain view of a goal a command returns to the client.
 * @param {object | undefined} goal  DeepSeek Harness's GoalView
 * @returns {object | null}
 */
export function goalView(goal) {
  if (!goal) return null;
  return {
    id: String(goal.id),
    revision: goal.revision,
    objective: goal.objective,
    phase: goal.phase,
    roundsStarted: goal.roundsStarted,
    maxGoalRounds: goal.maxGoalRounds,
    activation: goal.activation,
    ...(goal.blockedReason ? { blockedReason: { code: goal.blockedReason.code, message: goal.blockedReason.message } } : {}),
  };
}

/**
 * Carry out the client's `goal` command over DeepSeek Harness's goal service (its `/goal` command's cases).
 * @param {{ get: Function, create: Function, edit: Function, pause: Function, resume: Function, clear: Function }} goals  bound to the agent
 * @param {{ action?: string, objective?: string }} params
 * @returns {{ ok: boolean, text: string, goal: object | null }}
 */
export function runGoalCommand(goals, { action = "show", objective } = {}) {
  const current = goals.get();
  const ref = current ? { id: current.id, revision: current.revision } : null;
  const done = (title, goal) => ({ ok: true, text: renderGoal(title, goal), goal: goalView(goal) });
  const missing = () => ({ ok: false, text: `No goal is currently set; the ${action} action requires one. ${USAGE}`, goal: null });
  const text = typeof objective === "string" ? objective.trim() : "";
  switch (action) {
    case "show":
      return current ? done("Goal", current) : { ok: true, text: `No goal is currently set.\n${USAGE}`, goal: null };
    case "create":
      if (!text) return { ok: false, text: `A goal needs an objective.\n${USAGE}`, goal: goalView(current) };
      if (current && current.phase !== "complete") {
        return { ok: false, text: `A goal is already ${current.phase}. Use the edit action to change it or clear it before replacing it.`, goal: goalView(current) };
      }
      return done("Goal created", goals.create({ objective: text }));
    case "edit":
      if (!text) return { ok: false, text: `Goal editing requires a replacement objective.\n${USAGE}`, goal: goalView(current) };
      if (!current) return missing();
      if (current.phase === "complete") return done("Goal created", goals.create({ objective: text }));
      return done("Goal updated", goals.edit(ref, { objective: text }));
    case "pause":
      return current ? done("Goal paused", goals.pause(ref)) : missing();
    case "resume":
      return current ? done("Goal resumed", goals.resume(ref)) : missing();
    case "clear":
      if (!current) return { ok: true, text: "No goal to clear.", goal: null };
      goals.clear(ref);
      return { ok: true, text: "Goal cleared.", goal: null };
    default:
      return { ok: false, text: `Unknown goal action ${JSON.stringify(action)}. ${USAGE}`, goal: goalView(current) };
  }
}
