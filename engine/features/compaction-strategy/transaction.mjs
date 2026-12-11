// The session-log writes of a compaction that removes or rewrites surface nodes without a summary, shared by the
// rolling-drop, checkpoint-reset, and compaction-strategy features. Every replacement obeys DeepSeek Harness's
// session rules: it is one event over one contiguous span (R1, R2), it never covers node 0 (R3), the callers
// choose spans that keep tool calls with their results (R4), and it is priced by the `compaction/prune` event
// right before it, so the token meter follows (R5). A drop is not bracketed by `compaction/start` … `compaction/end`:
// DeepSeek Harness reads a bracket that ends without an error as holding one summary, and refuses to continue a
// session whose log has one without; its own tool-result pruner prunes outside a bracket too. The marker a drop leaves is a user message when it carries a notice. A silent marker is an empty
// developer message, which no request shows, inside an open step; outside one (a compaction before a turn's first
// step, or between turns) it is an empty user message, since DeepSeek Harness reads a developer message outside an
// open step as a corrupt log when it continues the session.
import { messageTokens } from "../token-budget/estimate.mjs";
import { DROP_SOURCE } from "./surface.mjs";

/**
 * The heuristic price of shadowed nodes under DeepSeek Harness's fixed estimator, which its meter folds.
 * @param {{ message: object | null }[]} items
 * @returns {number}
 */
export function shadowPrice(items) {
  return items.reduce((total, item) => total + (item.message ? messageTokens(item.message, "plain") : 0), 0);
}


/**
 * Replace contiguous spans of surface nodes with markers, each priced first.
 * @param {{ createUserMessage: Function, createDeveloperMessage: Function }} dsh
 * @param {object} session
 * @param {{ turn: number, step: number, open?: boolean, spans: { items: { seq: number, message: object | null }[], text?: string | null, data?: object }[] }} input
 *   `open`: whether that turn's step is open; `text`: the marker's notice, or none for a silent marker; `data`: what
 *   the marker's source records
 */
export function replaceSpans(dsh, session, { turn, step, open = true, spans }) {
  for (const span of spans) {
    const seqs = span.items.map((item) => item.seq);
    session.append("compaction/prune", { shadowedRange: { start: seqs[0], end: seqs.at(-1) }, shadowedSeqs: seqs, shadowedTokenCount: shadowPrice(span.items) });
    const options = { surfaceOp: { op: "replace", startSeq: seqs[0], endSeq: seqs.at(-1) }, sourceEventSeqs: [...seqs] };
    const source = { kind: DROP_SOURCE, ...(span.data ?? {}) };
    if (span.text) session.append("user/message", dsh.createUserMessage({ content: [{ type: "text", text: span.text }], source }), options);
    else if (!open) session.append("user/message", dsh.createUserMessage({ content: [], source }), options);
    else session.append("developer/message", { turn, step, message: dsh.createDeveloperMessage({ content: [], source }) }, options);
  }
}

/**
 * Replace single nodes with new content: a user message or a tool result whose text was clipped.
 * @param {{ createUserMessage: Function }} dsh
 * @param {object} session
 * @param {{ item: { seq: number, event: object, message: object }, content: object[] }[]} rewrites
 */
export function rewriteNodes(dsh, session, rewrites) {
  for (const { item, content } of rewrites) {
    session.append("compaction/prune", { shadowedRange: { start: item.seq, end: item.seq }, shadowedSeqs: [item.seq], shadowedTokenCount: shadowPrice([item]) });
    const options = { surfaceOp: { op: "replace", startSeq: item.seq, endSeq: item.seq }, sourceEventSeqs: [item.seq] };
    if (item.event.type === "tool/result") session.append("tool/result", { ...item.event.data, message: { ...item.event.data.message, content } }, options);
    else session.append("user/message", dsh.createUserMessage({ content, source: item.message.source ?? { kind: "user" } }), options);
  }
}

/**
 * The turn a session has open, from its log events in order, or null between turns.
 * @param {{ type: string, data?: { turn?: number } }[]} events
 * @returns {number | null}
 */
export function openTurn(events) {
  const last = events.findLast((event) => event.type === "turn/start" || event.type === "turn/end");
  return last?.type === "turn/start" && Number.isInteger(last.data?.turn) ? last.data.turn : null;
}

/**
 * Whether a session's newest step is open and is `turn`'s step `step`, from its log events in order.
 * @param {{ type: string, data?: { turn?: number, step?: number } }[]} events
 * @param {number} turn
 * @param {number} step
 * @returns {boolean}
 */
export function stepOpen(events, turn, step) {
  const last = events.findLast((event) => event.type === "step/start" || event.type === "step/end");
  return last?.type === "step/start" && last.data?.turn === turn && last.data?.step === step;
}
