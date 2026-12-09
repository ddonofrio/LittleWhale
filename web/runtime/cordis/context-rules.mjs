// A Cordis plugin of LittleWhale's own, mounted in an agent's preset when its harness compacts by dropping turns
// instead of summarizing them, which DeepSeek Harness's compaction cannot do. Before each step it estimates the
// agent's context; past the threshold it drops turns from the conversation:
//   rolling     the oldest turns, just enough to fall below the threshold less the headroom, keeping at most
//               `tailTurns` earlier turns;
//   checkpoint  every earlier turn but the first message of the conversation, the standing instructions.
// The current turn is never dropped. `reservedTokens` (or the model's output limit) is kept free of the window.
// See web/README.md, "The runtime".
import { contextText, roughTokens } from "../swarm-state.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-context-rules";

/** The model runtime, for the context window and output limit of the agent's model. */
export const inject = ["llm"];

const PACKAGES = new URL("../../../vendor/deepseek/packages/", import.meta.url);
const SOURCE = { kind: "littlewhale-swarm", form: "context" };

/**
 * Which surface nodes to drop, as indexes `[from, to]` into `turns`-grouped nodes, or null when none.
 * @param {{start: number, end: number, tokens: number}[]} turns  earlier turns, oldest first: node index ranges
 * @param {{strategy: string, total: number, limit: number, headroomPercent?: number, tailTurns?: number | null}} rule
 * @returns {{start: number, end: number, dropped: number} | null}  node indexes to replace, and how many turns
 */
export function turnsToDrop(turns, { strategy, total, limit, headroomPercent = 0, tailTurns = null }) {
  if (total <= limit || !turns.length) return null;
  if (strategy === "checkpoint") {
    // Keep the conversation's first message; drop the rest of the earlier turns.
    const start = turns[0].start + 1;
    const end = turns.at(-1).end;
    return start > end ? null : { start, end, dropped: turns.length };
  }
  const target = limit * (1 - headroomPercent / 100);
  let count = 0;
  let left = total;
  while (count < turns.length && (left > target || (tailTurns !== null && turns.length - count > tailTurns))) {
    left -= turns[count].tokens;
    count += 1;
  }
  return count ? { start: turns[0].start, end: turns[count - 1].end, dropped: count } : null;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ strategy: "rolling" | "checkpoint", thresholdPercent: number, headroomPercent?: number,
 *   tailTurns?: number | null, reservedTokens?: number | null }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await import(new URL("llm/llm/lib/index.js", PACKAGES).href);

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind !== "enter") return decision;
    const { session } = payload.agent;
    let info;
    try {
      info = await ctx.llm.resolveModelInfo(payload.modelSelection.provider, payload.modelSelection.model, payload.signal);
    } catch {
      return decision;
    }
    const window = info.context?.contextWindow;
    if (!window) return decision;
    const reserved = config.reservedTokens ?? info.defaultMaxTokens ?? 0;
    const limit = Math.min(Math.floor((window * config.thresholdPercent) / 100), window - reserved);

    // The conversation's nodes after the system prompt, grouped into turns at each message from the user.
    const nodes = session.surface.nodes;
    const items = nodes.map((seq) => ({ seq, message: session.deriveEventMessage(session.eventAt(seq)) }));
    const first = items[0]?.message?.role === "system" ? 1 : 0;
    const turns = [];
    for (let index = first; index < items.length; index += 1) {
      const message = items[index].message;
      const opens = message?.role === "user" && ["user", "agent-message"].includes(message.source?.kind ?? "user");
      if (opens || !turns.length) turns.push({ start: index, end: index, tokens: 0 });
      const turn = turns.at(-1);
      turn.end = index;
      if (message) turn.tokens += roughTokens(contextText([message]));
    }
    // The current turn's earlier steps stay.
    if (payload.step > 1 && turns.length) turns.pop();
    const total =
      roughTokens(contextText(items.map((item) => item.message).filter(Boolean))) + roughTokens(contextText(decision.messages));
    const drop = turnsToDrop(turns, { strategy: config.strategy, total, limit, headroomPercent: config.headroomPercent, tailTurns: config.tailTurns });
    if (!drop) return decision;

    const marker = createUserMessage({
      content: [{ type: "text", text: `[${drop.dropped} earlier turn${drop.dropped === 1 ? " was" : "s were"} dropped to free context.]` }],
      source: SOURCE,
    });
    session.append("user/message", marker, {
      surfaceOp: { op: "replace", startSeq: nodes[drop.start], endSeq: nodes[drop.end] },
      sourceEventSeqs: nodes.slice(drop.start, drop.end + 1),
    });
    return { ...decision, startsRequestSeries: true };
  });
}
