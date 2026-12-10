// The session-log writes of a compaction that removes or rewrites surface nodes without a summary, shared by the
// rolling-drop, checkpoint-reset, and compaction-strategy features. Every replacement obeys DeepSeek Harness's
// session rules: it is one event over one contiguous span (R1, R2), it never covers node 0 (R3), the callers
// choose spans that keep tool calls with their results (R4), and it is priced by the `compaction/prune` event
// right before it, inside a `compaction/start` … `compaction/end` bracket, so the token meter and the interface
// follow (R5). The marker a drop leaves is a user message when it carries a notice, and an empty developer
// message, which no request shows, when it does not.
import { randomUUID } from "node:crypto";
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
 * Open a compaction bracket, run `body`, and close it; a failure closes it with the error and is thrown again.
 * @param {object} session
 * @param {number | null} turn  the open turn, or null between turns
 * @param {(compactionId: string) => void} body
 * @returns {string}  the compaction's id
 */
export function bracket(session, turn, body) {
  const compactionId = randomUUID();
  const lifecycle = { compactionId, turn };
  session.append("compaction/start", lifecycle);
  try {
    body(compactionId);
  } catch (error) {
    try {
      session.append("compaction/end", { ...lifecycle, error: String(error?.message ?? error) });
    } catch {
      // The bracket stays open; DeepSeek Harness reads that as a compaction still under way.
    }
    throw error;
  }
  session.append("compaction/end", lifecycle);
  return compactionId;
}

/**
 * Replace contiguous spans of surface nodes with markers, each priced first.
 * @param {{ createUserMessage: Function, createDeveloperMessage: Function }} dsh
 * @param {object} session
 * @param {{ turn: number, step: number, spans: { items: { seq: number, message: object | null }[], text?: string | null, data?: object }[] }} input
 *   `text`: the marker's notice, or none for a silent marker; `data`: what the marker's source records
 */
export function replaceSpans(dsh, session, { turn, step, spans }) {
  for (const span of spans) {
    const seqs = span.items.map((item) => item.seq);
    session.append("compaction/prune", { shadowedRange: { start: seqs[0], end: seqs.at(-1) }, shadowedSeqs: seqs, shadowedTokenCount: shadowPrice(span.items) });
    const options = { surfaceOp: { op: "replace", startSeq: seqs[0], endSeq: seqs.at(-1) }, sourceEventSeqs: [...seqs] };
    const source = { kind: DROP_SOURCE, ...(span.data ?? {}) };
    if (span.text) session.append("user/message", dsh.createUserMessage({ content: [{ type: "text", text: span.text }], source }), options);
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
