// The nudges feature's Cordis plugin, at the root. On `tools/post-execute` it appends the tool-error nudge to a
// result that begins with an error prefix, where `noticePlacement` says (notices.mjs). On `agent/turn-stopping` it
// sends the act nudge, a steered user message, after a reply that announced an action without taking it, and it
// hides a reply that after a nudge only stalls again: a `plugin:littlewhale/nudges` record gives the answer the
// reply the nudge answered (the host reads its `turnEnd`, host/answer.mjs), and a notice reports it. The rules are
// rules.mjs. State is per agent and per turn.
import { importDsh } from "../../runtime/dsh.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { isNoticeResult, resultText, withNotice } from "./notices.mjs";
import { actNudgeText, isToolError, shouldNudge, shouldSuppress, TOOL_ERROR_NUDGE } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-nudges";

/** The tool pipeline's hooks, the bridge (notices), and the preset registry (which agent's tools to name). */
export const inject = ["tools", "littlewhale", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/nudges";

/** The source of the act nudge's user message. */
const SOURCE = { kind: "littlewhale-nudge", form: "notice" };

/** The `info.name` DeepSeek Harness gives a call refused at approval, which never ran. */
const APPROVAL_ERROR_NAME = "ApprovalError";

/** Told to the client when a stall after a nudge is not shown as the answer. */
export const SUPPRESSED_NOTICE = "The model's reply after the nudge only announced a tool call again, so it is not shown as the answer.";

/** The text parts of a message, joined. */
const textOf = (message) => (message?.content ?? []).filter((block) => block?.type === "text").map((block) => block.text ?? "").join("");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ actNudge: boolean, toolErrorNudge: boolean, placement: "tool-result" | "user-message", tools: Record<string, string[]> }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const message = (text, summary) => createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary } });

  /**
   * Per agent: the turn, whether a tool ran in it, the nudges sent, the stall the last one answered (normalized for
   * comparison, and as shown), and whether a reply to it is awaited.
   */
  const agents = new Map();
  const stateOf = (agent, turn) => {
    const id = String(agent.id);
    let state = agents.get(id);
    if (!state || (turn !== undefined && state.turn !== turn)) {
      state = { turn, acted: false, nudges: 0, nudgesAfterTools: 0, lastNudged: "", shown: "", pending: false };
      agents.set(id, state);
    }
    return state;
  };
  ctx.on("agent/disposed", ({ agent }) => agents.delete(String(agent.id)));
  ctx.on("agent/pre-step", (payload, next) => {
    stateOf(payload.agent, payload.turn);
    return next();
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (!exec.agent || isNoticeResult(result)) return decision;
    if (exec.parent === undefined && result?.error?.info?.name !== APPROVAL_ERROR_NAME) {
      const state = stateOf(exec.agent);
      state.acted = true;
      // A tool ran: the next stall is a new one, not a repeat of the one the last nudge answered.
      state.lastNudged = "";
    }
    if (!config.toolErrorNudge) return decision;
    const text = resultText(decision, result);
    if (!isToolError(text) || text.includes(TOOL_ERROR_NUDGE.trim())) return decision;
    return withNotice({ decision, result, text: TOOL_ERROR_NUDGE, placement: config.placement, message: (notice) => message(notice, "Tool error nudge") });
  });

  if (!config.actNudge) return;
  ctx.on("agent/turn-stopping", ({ agent, turn }) => {
    const last = agent.session.deriveMessages().findLast((item) => item.role === "assistant");
    if (!last || last.content.some((block) => block.type === "tool-call")) return;
    const state = stateOf(agent, turn);
    const text = textOf(last);
    const tools = config.tools[presetOf(ctx, agent)] ?? [];
    if (shouldNudge({ text, tools, acted: state.acted, nudges: state.nudges, nudgesAfterTools: state.nudgesAfterTools, lastNudged: state.lastNudged })) {
      state.nudges += 1;
      if (state.acted) state.nudgesAfterTools += 1;
      state.lastNudged = text.trim();
      state.shown = text;
      state.pending = true;
      agent.steer(message(actNudgeText(tools), "Nudged to call a tool"));
      return;
    }
    if (!state.pending) return;
    state.pending = false;
    if (!shouldSuppress(text, state.lastNudged)) return;
    try {
      appendPluginRecord(agent.session, RECORD, { kind: "suppressed", turn, turnEnd: { reason: "completed", text: state.shown } });
    } catch (error) {
      process.stderr.write(`littlewhale-nudges: could not record a suppressed reply: ${error?.message ?? error}\n`);
    }
    ctx.littlewhale.emit("notice", { level: "info", feature: "nudges", text: SUPPRESSED_NOTICE });
  });
}
