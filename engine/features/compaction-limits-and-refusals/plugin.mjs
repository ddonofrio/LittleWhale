// The compaction-limits-and-refusals feature's Cordis plugin, at the root. It provides
// `littlewhaleCompactionLimits`, which the compaction-triggers feature asks whether a turn may compact once more and
// tells when a prompt still does not fit: it is sent with a warning, the turn ends with Kilo Code's error, or the
// turn ends with Unsloth Studio's advice naming what fills the prompt (rules.mjs). On `tools/pre-execute` it refuses
// a tool call whose next request would leave the reply too little room.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { CANNOT_FIT_CODE, describeOversize, exhaustedText, noRoomForReply, oversizeAdvice, rescued, roleOfPart, unservableToolText } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-compaction-limits-and-refusals";

/** The bridge (notices), the token budget, the preset registry. */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/compaction-limits-and-refusals";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export async function apply(ctx, config) {
  const [{ LlmError }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);
  /** Compactions of each agent's current turn, by agent id. */
  const counts = new Map();
  const countOf = (agent, turn) => {
    const entry = counts.get(String(agent.id));
    return entry && entry.turn === turn ? entry.count : 0;
  };

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-compaction-limits-and-refusals: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /** What fills a prompt that cannot fit: Unsloth Studio's advice. */
  function adviceFor(agent, { entering = [], limits }) {
    const measurement = budget.measure(agent, { entering });
    const nodes = measurement.surface;
    const tokens = new Map(measurement.nodes.map((node) => [node.seq, node.tokens]));
    const shared = (nodes[0]?.message?.role === "system" ? tokens.get(nodes[0].seq) ?? 0 : 0) + measurement.tools;
    let part = null;
    let partTokens = 0;
    if (entering.length) {
      part = entering.at(-1);
      partTokens = budget.price(agent, entering);
    } else {
      const last = nodes.findLast((node) => node.message);
      part = last?.message ?? null;
      partTokens = last ? tokens.get(last.seq) ?? 0 : 0;
    }
    const newestUser = nodes.findLastIndex((node) => node.message?.role === "user");
    const turnTokens = entering.length ? measurement.entering : nodes.slice(Math.max(0, newestUser)).reduce((total, node) => total + (tokens.get(node.seq) ?? 0), 0);
    const irreducible = shared + turnTokens;
    return oversizeAdvice({ role: roleOfPart(part), part: partTokens + shared, irreducible, shared, window: limits.window });
  }

  ctx.provide("littlewhaleCompactionLimits", {
    /**
     * Whether an agent's turn may compact once more. With no limit it may while compacting helps: `stuck` says the
     * latest compaction left the prompt no smaller than the one before it.
     */
    allow(agent, turn, stuck = false) {
      const limit = optionsOf(agent).compactionAttempts;
      return limit === null ? !stuck : countOf(agent, turn) < limit;
    },
    /** Count one compaction of an agent's turn. */
    count(agent, turn) {
      counts.set(String(agent.id), { turn, count: countOf(agent, turn) + 1 });
    },
    /**
     * A prompt still over the budget after compacting: send it, or end the turn.
     * @param {object} agent
     * @param {{ reason: string, turn: number, initial: number, after: number, limits: { window: number, budget: number }, attempts: number, entering?: object[] }} input
     */
    async cannotFit(agent, input) {
      const { limits, initial, after, turn, reason } = input;
      if (rescued({ initial, after, window: limits.window, budget: limits.budget })) {
        record(agent.session, { kind: "rescued", turn, reason, initial, after, window: limits.window, budget: limits.budget });
        return;
      }
      const options = optionsOf(agent);
      const policy = options.whenContextCannotFit;
      if (policy === "sendAnyway") {
        record(agent.session, { kind: "sent-anyway", turn, reason, after, budget: limits.budget });
        ctx.littlewhale.emit("notice", { level: "warn", feature: "compaction-limits-and-refusals", text: `${budget.agentName(agent)}: the prompt (${after} tokens) is still over the budget (${limits.budget}); it is sent anyway.` });
        return;
      }
      const text = policy === "stopWithError" ? exhaustedText(options.compactionAttempts ?? input.attempts) : describeOversize(after, limits.window, adviceFor(agent, input));
      record(agent.session, { kind: policy === "stopWithError" ? "exhausted" : "refused", turn, reason, after, budget: limits.budget, text });
      throw new LlmError(text, CANNOT_FIT_CODE);
    },
  });

  // A tool call whose next request would leave the reply too little room does not run.
  ctx.on("tools/pre-execute", async (exec, next) => {
    const agent = exec.agent;
    if (!agent || exec.parent !== undefined || !optionsOf(agent).refuseToolCallsWithoutRoom) return next();
    const limits = await budget.limits(agent);
    if (limits.window === null) return next();
    const measured = budget.measure(agent).measured;
    if (!noRoomForReply(measured, limits.window)) return next();
    const reason = unservableToolText(exec.name, measured, limits.window);
    record(agent.session, { kind: "tool-refused", tool: exec.name, callId: exec.callId, measured, window: limits.window });
    return { kind: "deny", reason };
  });

  ctx.on("agent/disposed", ({ agent }) => counts.delete(String(agent.id)));
}
