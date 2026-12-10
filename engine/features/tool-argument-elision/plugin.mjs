// The tool-argument-elision feature's Cordis plugin, at the root. It provides `littlewhaleArgumentElision`, whose
// `beforeCompaction` compaction-triggers calls once a trigger fired, before any turn is summarized or dropped: it
// records, as `plugin:littlewhale/tool-argument-elision` `{ kind: "elided", through }`, that the answered calls before
// the newest surface node are sent with receipts for their large arguments from then on. The record is folded into a
// session projection, so a session a restarted node continues keeps it. Around each request of such an agent it asks
// the gateway to put the receipts in (transforms.mjs), and prices them for the token budget; the session log keeps
// the arguments whole. Before a tool call runs (`tools/pre-execute`), a call whose argument is a receipt copied from
// the history is refused.
import { importDsh } from "../../runtime/dsh.mjs";
import { textTokens } from "../token-budget/estimate.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { elidedCalls, receiptField, receiptRefusal } from "./rules.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-argument-elision";

/** The bridge (request fields), the token budget, the preset registry, the agents, the projections, the tools' hooks. */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "agentPresets", "agents", "sessionProjections", "tools"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/tool-argument-elision";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);
  /** Per session: the seq before which answered calls are sent with receipts (0: none). */
  const points = await ctx.sessionProjections.register({
    key: "littlewhaleArgumentElision",
    stateVersion: 1,
    stateSchema: { parse: (value) => (Number.isInteger(value) && value >= 0 ? value : 0) },
    init: () => 0,
    apply: (state, event) => (event?.type === RECORD && event.data?.kind === "elided" && Number.isInteger(event.data.through) ? Math.max(state, event.data.through) : state),
  });
  const throughOf = (agent) => {
    try {
      return points.stateOf(agent.session);
    } catch {
      return 0;
    }
  };
  const on = (agent) => Boolean(optionsOf(agent).elideToolArguments);

  /** The calls an agent's requests send with receipts now. */
  const callsOf = (agent) => {
    const through = throughOf(agent);
    if (!through) return new Map();
    const nodes = budget.log.nodes(agent.session);
    return nodes ? elidedCalls(nodes, through) : new Map();
  };

  /**
   * Elide the arguments of every answered call before the newest node, when the agent's option is on.
   * @param {object} agent
   * @param {{ reason?: string }} [input]
   * @returns {{ changed: boolean, calls?: number }}
   */
  function elide(agent, input = {}) {
    if (!on(agent)) return { changed: false };
    const nodes = budget.log.nodes(agent.session);
    if (!nodes?.length) return { changed: false };
    const before = throughOf(agent);
    const through = nodes.at(-1).seq;
    if (through <= before) return { changed: false };
    const now = elidedCalls(nodes, through);
    const earlier = before ? elidedCalls(nodes, before) : new Map();
    const fresh = [...now.keys()].filter((id) => !earlier.has(id));
    if (!fresh.length) return { changed: false };
    try {
      appendPluginRecord(agent.session, RECORD, { kind: "elided", through, reason: input.reason ?? "pressure", calls: fresh });
    } catch (error) {
      process.stderr.write(`littlewhale-tool-argument-elision: could not record the elision: ${error?.message ?? error}\n`);
      return { changed: false };
    }
    return { changed: true, calls: fresh.length };
  }

  // What the receipts save, priced as the request is measured (a negative addition).
  ctx.effect(() => budget.addition((agent, messages, estimator) => {
    if (!on(agent)) return 0;
    const calls = callsOf(agent);
    if (!calls.size) return 0;
    const sent = new Set(messages.flatMap((message) => (message?.role === "assistant" ? (message.content ?? []).filter((block) => block?.type === "tool-call").map((block) => String(block.id)) : [])));
    let saved = 0;
    for (const [id, call] of calls) if (sent.has(id)) saved += textTokens(call.args, estimator) - textTokens(call.receipt, estimator);
    return -saved;
  }), "littlewhale-tool-argument-elision.pricing");

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (!agent || !on(agent)) return next();
    const calls = callsOf(agent);
    if (calls.size) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: { calls: Object.fromEntries([...calls].map(([id, call]) => [id, { d: call.digest, p: call.kind }])) } });
    return next();
  });

  // A receipt copied into a new call is not content: the call is refused before it runs.
  ctx.on("tools/pre-execute", async (exec, next) => {
    if (!exec.agent || !on(exec.agent)) return next();
    const field = receiptField(exec.arguments ?? {}, "", exec.name === "edit" ? ["old_string"] : []);
    if (field !== null) return { kind: "deny", reason: receiptRefusal(exec.name, field) };
    return next();
  });

  ctx.provide("littlewhaleArgumentElision", {
    /** The tool-argument-elision options of an agent. */
    optionsOf,
    /** Called by compaction-triggers once a trigger fired, before any turn is summarized or dropped. */
    beforeCompaction: (agent, input) => elide(agent, input),
    /** The calls an agent's requests send with receipts now, by call id. */
    calls: callsOf,
  });
}
