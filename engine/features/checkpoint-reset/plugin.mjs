// The checkpoint-reset feature's Cordis plugin, at the root. It provides `littlewhaleCheckpoint`, which the
// compaction-strategy feature runs for an agent whose strategy is `checkpoint`: every earlier turn is dropped at
// once, leaving node 0, the user's earlier instructions carried forward word for word (rules.mjs), and the newest
// turn, whose tool exchanges go oldest first only as far as needed. The block is kept as a
// `plugin:littlewhale/checkpoint-reset` record and, around each request, merged into the system message by the
// gateway (transforms.mjs; DECISIONS C6). A reset that cannot fit says so, and the strategy drops turns instead.
import { importDsh } from "../../runtime/dsh.mjs";
import { groupTurns, isTurnStart, roleOf, runsOf, textOf } from "../compaction-strategy/surface.mjs";
import { bracket, replaceSpans } from "../compaction-strategy/transaction.mjs";
import { carriedItems, holdTarget, renderBlock } from "./rules.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-checkpoint-reset";

/** The bridge (request fields), the token budget, the agents. */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "agents"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/checkpoint-reset";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export async function apply(ctx) {
  const [{ createUserMessage, createDeveloperMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const dsh = { createUserMessage, createDeveloperMessage };
  const budget = ctx.littlewhaleTokenBudget;
  /** The newest block of each session, by session id. */
  const blocks = new Map();

  /** The archive's seam: whether the dropped turns can be searched, and where a transcript is kept. */
  const archiveOf = (agent) => {
    const archive = ctx.get("littlewhaleArchive");
    return { searchable: Boolean(archive?.searchable?.(agent)), transcriptPath: archive?.transcriptPath?.(agent) ?? null };
  };

  /** The block an agent's requests carry now. */
  function blockOf(agent) {
    const id = String(agent.session.id);
    if (!blocks.has(id)) {
      const last = budget.log.events(agent.session).findLast((event) => event.type === RECORD && event.data?.kind === "block");
      blocks.set(id, last ? { items: last.data.items, text: last.data.text } : { items: [], text: "" });
    }
    return blocks.get(id);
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
    const isTurn = (item) => isTurnStart(item.message);
    const entering = items.findIndex((item) => item.seq === null || item.seq === undefined);
    let newest = entering >= 0 && items.slice(entering).some(isTurn) ? entering : -1;
    if (newest < 0) for (let index = items.length - 1; index >= from && newest < 0; index -= 1) if (isTurn(items[index]) && items[index].seq !== null) newest = index;
    if (newest < 0) newest = items.length;
    const onSurface = (index) => items[index].seq !== null && items[index].seq !== undefined;
    const evict = [];
    for (let index = from; index < newest; index += 1) if (onSurface(index) && !items[index].protected) evict.push(index);
    // The turn in progress: its tool exchanges after the newest user message, all but the last group.
    const live = items.map((item, index) => ({ ...item, index })).slice(newest + 1).filter((item) => onSurface(item.index));
    const liveGroups = live.length ? groupTurns(live).slice(0, -1).map((group) => group.map((at) => live[at].index)) : [];
    const prior = blockOf(agent);
    const dropped = evict.filter((index) => isTurn(items[index])).map((index) => ({ text: textOf(items[index].message), media: (items[index].message.content ?? []).some?.((block) => block?.type === "image") }));
    let carried = carriedItems({ dropped, prior: prior.items, budget: promptBudget, price: (text) => priceText(agent, text) });
    const where = archiveOf(agent);
    let text = renderBlock(carried, where);
    const evicted = evict.reduce((total, index) => total + items[index].tokens, 0);
    let after = job.measured - evicted - priceText(agent, prior.text) + priceText(agent, text);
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
    const removed = [...evict, ...released];
    if (!removed.length) return { changed: false, after: job.measured, nothingToDrop: true };
    const spans = runsOf(removed).map((run) => ({ items: run.map((index) => items[index]), data: { strategy: "checkpoint" } }));
    bracket(agent.session, job.turn, () => replaceSpans(dsh, agent.session, { turn: job.turn ?? 0, step: job.step ?? 0, spans }));
    try {
      appendPluginRecord(agent.session, RECORD, { kind: "block", items: carried, text });
    } catch (error) {
      process.stderr.write(`littlewhale-checkpoint-reset: could not record the block: ${error?.message ?? error}\n`);
    }
    blocks.set(String(agent.session.id), { items: carried, text });
    return { changed: true, after, detail: { dropped: evict.length, released: released.length, carried: carried.length } };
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
  ctx.on("session/disposed", (session) => blocks.delete(String(session?.id)));

  ctx.provide("littlewhaleCheckpoint", { run, blockOf });
}
