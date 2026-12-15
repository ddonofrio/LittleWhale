// The repeated-calls feature's Cordis plugin, at the root. On `tools/pre-execute` it counts each call of an agent
// (rules.mjs) and, at the thresholds, refuses a skipped repeat with the duplicate notice or asks the user through
// DeepSeek Harness's approval channel, which the host turns into an interaction. On `tools/post-execute` it records
// how the call ended, gives a skipped repeat its notice as the result the model reads (without the `Error:` the
// pipeline puts on a refusal), and adds a reminder where `nudges.noticePlacement` says. A repeat the user refused,
// or nobody could answer, ends the turn as blocked at the next step. When skipped repeats reach
// `repeatForceFinalAfter`, the step-limit feature's `littlewhaleFinalPass` service makes the next request the final
// pass. A call denied because its tool is taken away after failing calls gets the taken notice the same way; the
// denial that takes a tool, and the moment it is given back (a call of another tool executed, `tools/execute`, or a
// user message or a new turn), are recorded. Only executed calls count: not one refused before it ran, nor one whose
// arguments its tool refused. The tools a request offers are left as they are, so that a short
// removal does not change the prompt the provider caches. Calls made by a program (`run_code`) are not counted.
// State is per agent.
import { importDsh } from "../../runtime/dsh.mjs";
import { isInvalidArguments } from "../malformed-call-breaker/rule.mjs";
import { NOTICE_INFO_NAME, withNotice } from "../nudges/notices.mjs";
import { afterCall, beforeCall, newState, startStep, toolRan, wildcard } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-repeated-calls";

/** The tool pipeline's hooks. */
export const inject = ["tools"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/repeated-calls";

/** The error code of a skipped repeat. */
export const DUPLICATE_CALL = "DUPLICATE_CALL";

/** The error code of a call denied because its tool is taken away. */
export const TOOL_TAKEN_AWAY = "TOOL_TAKEN_AWAY";

/** The `info.name` DeepSeek Harness gives a call refused at approval. */
const APPROVAL_ERROR_NAME = "ApprovalError";

/** The source of a reminder placed as a user message. */
const SOURCE = { kind: "littlewhale-repeated-calls", form: "notice" };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ detection: string, action: string, thresholds: number[], forceFinalAfter: number | null, takeAwayAt: number | null, takeAwayFor: "until-another-tool" | "rest-of-turn",
 *   ignore: string[], placement: "tool-result" | "user-message" }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const options = {
    detection: config.detection,
    action: config.action,
    thresholds: config.thresholds,
    forceFinalAfter: config.forceFinalAfter,
    takeAwayAt: config.takeAwayAt ?? null,
    takeAwayFor: config.takeAwayFor ?? "until-another-tool",
    ignore: config.ignore.map(wildcard),
  };
  const message = (text) => createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary: "Repeated tool call" } });

  /** Per agent: the rules' state, the decision for each call in flight by call id, and whether the turn must end. */
  const agents = new Map();
  const entryOf = (agent) => {
    const id = String(agent.id);
    let entry = agents.get(id);
    if (!entry) agents.set(id, (entry = { state: newState(), calls: new Map(), executed: new Set(), endTurn: false }));
    return entry;
  };
  ctx.on("agent/disposed", ({ agent }) => agents.delete(String(agent.id)));

  /** Whether a call's result is still in the messages the agent sends. */
  const shownIn = (agent, callId) => agent.session.deriveMessages().some((item) => item.role === "tool" && item.toolCallId === callId);

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-repeated-calls: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  ctx.on("agent/pre-step", (payload, next) => {
    const entry = entryOf(payload.agent);
    const back = startStep(entry.state, { turn: payload.turn, step: payload.step, userMessage: (payload.messages ?? []).some((item) => item?.source?.kind === "user") });
    for (const tool of back) record(payload.agent, { kind: "give-back", tool, turn: payload.turn });
    if (entry.endTurn) {
      entry.endTurn = false;
      return { kind: "reject" };
    }
    return next();
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    if (!exec.agent || exec.parent !== undefined) return next();
    const entry = entryOf(exec.agent);
    const decision = beforeCall(entry.state, { tool: exec.name, args: exec.arguments, options, shown: (callId) => shownIn(exec.agent, callId) });
    entry.calls.set(exec.callId, decision);
    if (decision.kind === "taken") {
      if (decision.first) record(exec.agent, { kind: "take-away", tool: exec.name, turn: entry.state.turn, count: decision.count });
      return { kind: "deny", reason: decision.notice, info: { name: NOTICE_INFO_NAME, code: TOOL_TAKEN_AWAY } };
    }
    if (decision.kind === "skip") {
      if (decision.forceFinal) {
        record(exec.agent, { kind: "force-final", tool: exec.name, turn: entry.state.turn });
        // Looked up when needed, not injected: the plugin runs whether or not the step-limit feature is mounted.
        ctx.get("littlewhaleFinalPass")?.force(exec.agent);
      }
      return { kind: "deny", reason: decision.notice, info: { name: NOTICE_INFO_NAME, code: DUPLICATE_CALL } };
    }
    if (decision.kind === "ask") {
      // The other rules decide first: a call they refuse or ask about is not asked about twice.
      const inner = await next();
      if (inner.kind !== "allow") return inner;
      return { kind: "ask", reason: decision.reason, displayReason: { en: decision.reason } };
    }
    return next();
  });

  // A call that reaches its tool's body was executed: under until-another-tool, it gives the other taken tools back.
  ctx.on("tools/execute", async (exec, next) => {
    if (exec.agent && exec.parent === undefined) entryOf(exec.agent).executed.add(exec.callId);
    return next();
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (!exec.agent || exec.parent !== undefined) return decision;
    const entry = entryOf(exec.agent);
    const mine = entry.calls.get(exec.callId);
    entry.calls.delete(exec.callId);
    // Only an executed call counts toward taking a tool or gives one back: a call refused before it ran belongs to the
    // rule that refused it. A tool checks its arguments inside its body, so a call whose arguments it refused (the
    // malformed-call breaker's) reached the body but did no work, and is a refusal too.
    if (entry.executed.delete(exec.callId) && !isInvalidArguments(result)) {
      const back = toolRan(entry.state, { tool: exec.name, key: mine?.key, failed: result?.isError === true, options });
      for (const tool of back) record(exec.agent, { kind: "give-back", tool, turn: entry.state.turn });
    }
    if (!mine?.key) return decision;
    if (mine.kind === "skip" || mine.kind === "taken") {
      const contexts = decision.additionalContexts ?? [];
      return { kind: "accept", content: [{ type: "text", text: mine.notice }], ...(contexts.length ? { additionalContexts: contexts } : {}) };
    }
    if (mine.kind === "ask" && result?.error?.info?.name === APPROVAL_ERROR_NAME) {
      entry.endTurn = true;
      return decision;
    }
    afterCall(entry.state, { tool: exec.name, key: mine.key, callId: exec.callId, failed: result?.isError === true });
    if (!mine.reminder) return decision;
    return withNotice({ decision, result, text: `\n\n${mine.reminder}`, placement: config.placement, message });
  });
}
