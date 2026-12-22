// The task-chronometer feature's Cordis plugin, at the root of a node, so it sees every agent. After a tool call
// (`tools/post-execute`) of an agent that is on a task, it adds how long the agent has been on it, at each interval
// (rules.mjs), where `nudges.noticePlacement` says. The task and its start come from the smart-planner feature
// (`littlewhaleSmartPlanner`); an agent without one is told nothing. State is per agent, dropped with it.
import { importDsh } from "../../runtime/dsh.mjs";
import { createClock } from "../date-time/clock.mjs";
import { withNotice } from "../nudges/notices.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { chronometer, elapsedText } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-task-chronometer";

/** The preset registry, to know which agents are told. */
export const inject = ["agentPresets"];

/** The source of a notice placed as a message of its own. */
const SOURCE = { kind: "littlewhale-task-chronometer", form: "notice" };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, placement: "tool-result" | "user-message", clockFile?: string }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const clock = createClock(config.clockFile);
  const optionsOf = agentOptions(ctx, config.table);
  /** What each agent was last told, by session. */
  const told = new Map();
  ctx.on("agent/disposed", ({ agent }) => told.delete(String(agent.session.id)));

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const { agent } = exec;
    if (!agent || exec.parent !== undefined) return decision;
    const options = optionsOf(agent);
    const task = options.taskChronometer ? ctx.get("littlewhaleSmartPlanner")?.currentTask(agent) : null;
    if (!task) return decision;
    const id = String(agent.session.id);
    const outcome = chronometer({ task, now: clock.now(), minutes: options.chronometerMinutes, told: told.get(id) ?? null });
    told.set(id, outcome.told);
    if (outcome.minutes === null) return decision;
    const text = elapsedText(outcome.minutes);
    return withNotice({ decision, result, text: `\n\n${text}`, placement: config.placement, message: (notice) => createUserMessage({ content: [{ type: "text", text: notice }], source: { ...SOURCE, summary: text } }) });
  });
}
