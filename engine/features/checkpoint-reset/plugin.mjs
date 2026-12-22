// The checkpoint-reset feature's Cordis plugin, at the root. It provides `littlewhaleCheckpoint`, which the
// compaction-strategy feature runs for an agent whose strategy is `checkpoint`: every earlier turn is dropped at
// once, leaving node 0, the user's earlier instructions carried forward word for word (rules.mjs), and the newest
// turn, whose tool exchanges go oldest first only as far as needed. The block is kept as a
// `plugin:littlewhale/checkpoint-reset` record and, around each request, merged into the system message by the
// gateway (transforms.mjs; DECISIONS C6). A reset that cannot fit says so, and the strategy drops turns instead.
import { importDsh } from "../../runtime/dsh.mjs";
import { groupTurns, roleOf, runsOf, textOf, turnStartOf } from "../compaction-strategy/surface.mjs";
import { replaceSpans } from "../compaction-strategy/transaction.mjs";
import { carriedItems, completedToolAnswer, holdTarget, renderBlock } from "./rules.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-checkpoint-reset";

/** The bridge (request fields), the token budget, the agents. */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "agents", "sessionProjections"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/checkpoint-reset";

/** No block. */
const EMPTY = Object.freeze({ items: [], text: "" });

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export async function apply(ctx) {
  const [{ createUserMessage, createDeveloperMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const dsh = { createUserMessage, createDeveloperMessage };
  const budget = ctx.littlewhaleTokenBudget;
  /**
   * The newest block of each session: its `block` records folded into a session projection, so a session a restarted
   * node continues keeps its block.
   */
  const blocks = await ctx.sessionProjections.register({
    key: "littlewhaleCheckpointBlock",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value && Array.isArray(value.items) && typeof value.text === "string" ? value : EMPTY) },
    init: () => EMPTY,
    apply: (state, event) => (event?.type === RECORD && event.data?.kind === "block" ? { items: event.data.items ?? [], text: event.data.text ?? "" } : state),
  });

  /** The archive's seam: whether the dropped turns can be searched, and where a transcript is kept. */
  const archiveOf = (agent) => {
    const archive = ctx.get("littlewhaleArchive");
    return { searchable: Boolean(archive?.searchable?.(agent)), transcriptPath: archive?.transcriptPath?.(agent) ?? null };
  };

  /** The block an agent's requests carry now. */
  function blockOf(agent) {
    try {
      return blocks.stateOf(agent.session);
    } catch {
      return EMPTY;
    }
  }

  const priceText = (agent, text) => (text ? budget.price(agent, [{ role: "user", content: [{ type: "text", text }] }]) : 0);

  /**
   * Reset an agent's context to node 0, the carried-forward block, and the newest turn.
   * @param {object} agent
   * @param {{ items: object[], measured: number, limits: { budget: number | null, window: number | null }, turn: number | null, step: number }} job
   * @returns {{ changed: boolean, after: number, cannotFit?: boolean, nothingToDrop?: boolean, detail?: object }}
   */
  function run(agent, job) {
    const { items } = job;
    const promptBudget = job.limits.budget ?? job.window;
    let from = 0;
    while (from < items.length && roleOf(items[from].message) === "system") from += 1;
    const startsTurn = turnStartOf(agent);
    const isTurn = (item) => startsTurn(item.message);
    const entering = items.findIndex((item) => item.seq === null || item.seq === undefined);
    let newest = entering >= 0 && items.slice(entering).some(isTurn) ? entering : -1;
    if (newest < 0) for (let index = items.length - 1; index >= from && newest < 0; index -= 1) if (isTurn(items[index]) && items[index].seq !== null) newest = index;
    if (newest < 0) newest = items.length;
    const onSurface = (index) => items[index].seq !== null && items[index].seq !== undefined;
    let evict = [];
    for (let index = from; index < newest; index += 1) if (onSurface(index) && !items[index].protected) evict.push(index);
    // The turn in progress: its tool exchanges after the newest user message, all but the last group.
    const live = items.map((item, index) => ({ ...item, index })).slice(newest + 1).filter((item) => onSurface(item.index));
    const liveGroups = live.length ? groupTurns(live).slice(0, -1).map((group) => group.map((at) => live[at].index)) : [];
    const prior = blockOf(agent);
    const where = archiveOf(agent);
    /** The block and the prompt's size after evicting `list` (positions) and the released `freed` tokens. */
    const project = (list, freed = 0) => {
      const dropped = list.filter((index) => isTurn(items[index])).map((index) => ({ text: textOf(items[index].message), media: (items[index].message.content ?? []).some?.((block) => block?.type === "image") }));
      const carried = carriedItems({ dropped, prior: prior.items, budget: promptBudget, price: (text) => priceText(agent, text) });
      const text = renderBlock(carried, where);
      const evicted = list.reduce((total, index) => total + items[index].tokens, 0);
      return { carried, text, after: job.measured - evicted - freed - priceText(agent, prior.text) + priceText(agent, text) };
    };
    let { carried, text, after } = project(evict);
    const released = [];
    const hold = holdTarget(promptBudget);
    for (const group of liveGroups) {
      if (after <= hold) break;
      if (group.some((index) => items[index].protected)) continue;
      released.push(...group);
      after -= group.reduce((total, index) => total + items[index].tokens, 0);
    }
    if (after > promptBudget && text) {
      after -= priceText(agent, text);
      carried = [];
      text = "";
    }
    if (after > promptBudget) return { changed: false, after: job.measured, cannotFit: true };
    // The previous question and its final answer after a tool loop are restored when they fit under the hold target
    // (Unsloth Studio's `_try_completed_tool_answer`); not after a manual reset, which starts anew.
    let restored = false;
    const pair = job.reason === "manual" || newest >= items.length ? null : completedToolAnswer(items.map((item) => item.message), newest, startsTurn);
    if (pair && pair.every((index) => evict.includes(index))) {
      const kept = evict.filter((index) => !pair.includes(index));
      const freed = released.reduce((total, index) => total + items[index].tokens, 0);
      const candidate = project(kept, freed);
      if (!text) candidate.after -= priceText(agent, candidate.text);
      if (candidate.after > 0 && candidate.after <= hold) {
        evict = kept;
        carried = text ? candidate.carried : [];
        text = text ? candidate.text : "";
        after = candidate.after;
        restored = true;
      }
    }
    const removed = [...evict, ...released];
    if (!removed.length) return { changed: false, after: job.measured, nothingToDrop: true };
    const spans = runsOf(removed).map((run) => ({ items: run.map((index) => items[index]), data: { strategy: "checkpoint" } }));
    replaceSpans(dsh, agent.session, { turn: job.turn ?? 0, step: job.step ?? 0, open: job.open, spans });
    try {
      appendPluginRecord(agent.session, RECORD, { kind: "block", items: carried, text });
    } catch (error) {
      process.stderr.write(`littlewhale-checkpoint-reset: could not record the block: ${error?.message ?? error}\n`);
    }
    return { changed: true, after, detail: { dropped: evict.length, released: released.length, carried: carried.length, ...(restored ? { restoredAnswer: true } : {}) } };
  }

  // The block, merged into the system message when the request is built, and priced.
  ctx.effect(() => budget.addition((agent) => priceText(agent, blockOf(agent).text)), "littlewhale-checkpoint-reset.pricing");
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    const text = agent ? blockOf(agent).text : "";
    if (text) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: { text } });
    return next();
  });

  ctx.provide("littlewhaleCheckpoint", { run, blockOf });
}
