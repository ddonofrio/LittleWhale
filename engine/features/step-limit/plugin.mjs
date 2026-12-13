// The step-limit feature's Cordis plugin, at the root, so it sees every agent. It keeps each agent's turn state
// (rule.mjs) and applies it: at each step (`agent/pre-step`) it counts the step, adds Kilo Code's last-step prompt,
// starts the final pass, or ends a turn whose model still asks for a tool; around each model call (`llm/stream`) it
// sets `tool_choice: none` or drops the tools through the gateway; it refuses tool calls once the tools are gone
// (`tools/pre-execute`), notes which steps ran a tool (`tools/execute`), and appends Unsloth Studio's budget notice
// to the last tool result of the step that used the budget (`tools/post-execute`), and the steps-left notice to the
// last result of the step after which that many steps remain, where `nudges.noticePlacement` says. It provides
// `littlewhaleFinalPass`, with which tool-call-caps and repeated-calls force the same final pass. Each agent runs
// under its own limit, found by its preset at the start of each turn.
import { withNotice } from "../nudges/notices.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { BUDGET_EXHAUSTED_NUDGE, budgetSpentByStep, enterStep, FINAL_ANSWER_TOOL_LIMIT_MESSAGE, limitsOf, NO_ANSWER_REASON, refusal, requestFields, startTurn, stepsLeftDue, stepsLeftText } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-step-limit";

/** The bridge, for request fields, and the presets, to know whose limit applies. */
export const inject = ["littlewhale", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/step-limit";

/** The source of the messages this feature adds. */
const SOURCE_KIND = "littlewhale-step-limit";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ options: import("./rule.mjs").Limits, agents?: import("./rule.mjs").AgentLimits, placement?: "tool-result" | "user-message" }} config
 */
export async function apply(ctx, config) {
  const [{ appendPluginRecord }, { createUserMessage }] = await Promise.all([importDsh("core/session/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  /** Per session: the agent's limits, the turn state, the tool calls of the current step, and how many of them have been committed. */
  const agents = new Map();
  const of = (id) => agents.get(String(id));

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-step-limit: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  ctx.on("agent/pre-step", async (payload, next) => {
    const id = String(payload.agent.session.id);
    let entry = agents.get(id);
    if (!entry || entry.state.turn !== payload.turn) {
      const limits = limitsOf(config.options, config.agents, presetOf(ctx, payload.agent));
      entry = { limits, state: startTurn(limits, payload.turn), calls: 0, committed: 0 };
      agents.set(id, entry);
    }
    const { state, messages, end, entered } = enterStep(entry.limits, entry.state, payload.step);
    entry.state = state;
    entry.calls = 0;
    entry.committed = 0;
    if (end) {
      record(payload.agent, { kind: "no-answer", turn: payload.turn, step: payload.step, turnEnd: { reason: NO_ANSWER_REASON, text: FINAL_ANSWER_TOOL_LIMIT_MESSAGE } });
      return { kind: "reject" };
    }
    if (entered) record(payload.agent, { kind: "final-pass", turn: payload.turn, step: payload.step, counted: state.counted, maxSteps: entry.limits.maxSteps });
    const decision = await next();
    if (decision.kind !== "enter" || !messages.length) return decision;
    const added = messages.map((text) => createUserMessage({ content: [{ type: "text", text }], source: { kind: SOURCE_KIND, form: "notice", summary: text.split("\n")[0].slice(0, 100) } }));
    return { ...decision, messages: [...decision.messages, ...added] };
  });

  ctx.on("llm/stream", (options, next) => {
    if (options?.sessionId === undefined) return next();
    const entry = of(options.sessionId);
    const fields = entry ? requestFields(entry.state) : null;
    if (fields) ctx.littlewhale.request(String(options.sessionId), fields);
    return next();
  });

  // The number of tool calls in each step, from the model's answer, which is logged before its calls run.
  ctx.on("session/event", (session, event) => {
    if (event.type !== "assistant/message") return;
    const entry = of(session.id);
    if (entry) entry.calls = (event.data?.message?.content ?? []).filter((block) => block?.type === "tool-call").length;
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    const entry = exec.parent === undefined && exec.agent ? of(exec.agent.session.id) : undefined;
    if (!entry) return next();
    entry.state.called = true;
    const reason = refusal(entry.state);
    if (reason) return { kind: "deny", reason };
    return next();
  });

  ctx.on("tools/execute", async (exec, next) => {
    const entry = exec.parent === undefined && exec.agent ? of(exec.agent.session.id) : undefined;
    if (entry) entry.state.ran = true;
    return next();
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const entry = exec.parent === undefined && exec.agent ? of(exec.agent.session.id) : undefined;
    if (!entry) return decision;
    entry.committed += 1;
    if (entry.committed !== entry.calls) return decision;
    const left = stepsLeftDue(entry.limits, entry.state);
    if (left !== null) {
      entry.state = { ...entry.state, noticed: true };
      const text = stepsLeftText(left);
      const message = () => createUserMessage({ content: [{ type: "text", text }], source: { kind: SOURCE_KIND, form: "notice", summary: text.slice(0, 100) } });
      return withNotice({ decision, result, text: `\n\n${text}`, placement: config.placement ?? "tool-result", message });
    }
    if (decision.kind !== "accept" || !budgetSpentByStep(entry.limits, entry.state)) return decision;
    const content = decision.content ?? result.content ?? [];
    return { ...decision, content: [...content, { type: "text", text: `\n\n${BUDGET_EXHAUSTED_NUDGE}` }] };
  });

  ctx.on("agent/disposed", ({ agent }) => agents.delete(String(agent.session.id)));

  ctx.provide("littlewhaleFinalPass", {
    /**
     * Run the final pass at the agent's next step, as the step limit would: tools listed, `tool_choice: none`.
     * @param {{ session: { id: unknown } }} agent
     */
    force(agent) {
      const entry = of(agent.session.id);
      if (entry) entry.state = { ...entry.state, forced: true };
    },
  });
}
