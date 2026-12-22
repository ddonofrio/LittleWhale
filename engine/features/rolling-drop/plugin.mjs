// The rolling-drop feature's Cordis plugin, at the root. It provides `littlewhaleRollingDrop`, which the
// compaction-strategy feature runs for an agent whose strategy is `rolling` (and for a checkpoint that cannot fit):
// whole turns are dropped oldest first until the prompt is under the trim target (rules.mjs `planDrop`), each
// contiguous run of them replaced by one marker, priced first and bracketed (compaction-strategy/transaction.mjs).
// Around each request of an agent whose surface holds a drop marker, it asks the gateway to put the placeholder
// assistant text between two user messages the drop left touching (transforms.mjs).
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { isDropMarker, roleOf, runsOf, turnStartOf } from "../compaction-strategy/surface.mjs";
import { replaceSpans } from "../compaction-strategy/transaction.mjs";
import { dropNoticeText, OMITTED_TOOL_EXCHANGE, planDrop, RECALL_RESERVE, trimTarget } from "./rules.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-rolling-drop";

/** The bridge (request fields), the token budget (measurement and pricing), the preset registry, the agents. */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "agentPresets", "agents"];

/**
 * Where, among a request's user messages, a drop left two of them touching: the ordinals of the second of each pair.
 * @param {{ seq: number, message: object | null }[]} nodes  the surface, in order
 * @returns {number[]}
 */
export function touchingAfterDrops(nodes) {
  const ordinals = [];
  let users = 0;
  let previous = null;
  let crossed = false;
  for (const node of nodes) {
    const message = node.message;
    if (!message) {
      if (isDropMarker(node.event?.data?.message)) crossed = true;
      continue;
    }
    if (roleOf(message) === "user") {
      if (roleOf(previous) === "user" && (crossed || isDropMarker(previous))) ordinals.push(users);
      users += 1;
    }
    previous = message;
    crossed = false;
  }
  return ordinals;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage, createDeveloperMessage, createAssistantMessage } = await importDsh("llm/llm/lib/index.js");
  const dsh = { createUserMessage, createDeveloperMessage };
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);

  /** Whether the conversation archive can find what a drop removes (its seam; none until that feature exists). */
  const searchable = (agent) => Boolean(ctx.get("littlewhaleArchive")?.searchable?.(agent));

  /**
   * Drop an agent's oldest whole turns until its prompt is under the trim target.
   * @param {object} agent
   * @param {{ items: object[], measured: number, threshold: number, target?: number, turn: number | null, step: number, limits: object }} job
   * @returns {{ changed: boolean, after: number, dropped?: number, turns?: number, nothingToDrop?: boolean, detail?: object }}
   */
  function run(agent, job) {
    const options = optionsOf(agent);
    const canSearch = searchable(agent);
    const startsTurn = turnStartOf(agent);
    const target = job.target ?? trimTarget({ threshold: job.threshold, headroomPercent: options.headroomPercent, recallReserve: canSearch ? RECALL_RESERVE : 0 });
    const plan = planDrop({ items: job.items, current: job.measured, target, minBite: options.headroomPercent > 0, startsTurn });
    if (!plan.drop.length) return { changed: false, after: job.measured, nothingToDrop: true, detail: { target, nothingToDrop: true } };
    const spans = runsOf(plan.drop).map((run) => {
      const items = run.map((at) => job.items[at]);
      const turns = items.reduce((count, item) => count + (isDropMarker(item.message) ? (item.message.source?.turns ?? 0) : startsTurn(item.message) ? 1 : 0), 0);
      return { items, turns, text: options.dropNotice ? dropNoticeText(Math.max(1, turns), canSearch) : null, data: { strategy: "rolling", turns } };
    });
    replaceSpans(dsh, agent.session, { turn: job.turn ?? 0, step: job.step, open: job.open, spans });
    const markers = spans.reduce((total, span) => total + (span.text ? budget.price(agent, [createUserMessage({ content: [{ type: "text", text: span.text }], source: { kind: "user" } })]) : 0), 0);
    return { changed: true, after: plan.after + markers, dropped: plan.drop.length, turns: plan.turns, detail: { target, dropped: plan.drop.length } };
  }

  // The placeholder between two user messages a drop left touching, priced as the request is measured.
  const placeholder = createAssistantMessage({ content: [{ type: "text", text: OMITTED_TOOL_EXCHANGE }], source: { provider: "littlewhale", model: "rolling-drop" } });
  const touching = (agent) => {
    const nodes = budget.log.nodes(agent.session);
    return nodes ? touchingAfterDrops(nodes) : [];
  };
  ctx.effect(() => budget.addition((agent) => {
    const count = touching(agent).length;
    return count ? count * budget.price(agent, [placeholder]) : 0;
  }), "littlewhale-rolling-drop.pricing");

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    const before = agent ? touching(agent) : [];
    if (before.length) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: { before, text: OMITTED_TOOL_EXCHANGE } });
    return next();
  });

  ctx.provide("littlewhaleRollingDrop", {
    run,
    searchable,
    /** The notice a drop of `turns` turns leaves for an agent, or null when its dropNotice is off. */
    notice: (agent, turns) => (optionsOf(agent).dropNotice ? dropNoticeText(Math.max(1, turns), searchable(agent)) : null),
  });
}
