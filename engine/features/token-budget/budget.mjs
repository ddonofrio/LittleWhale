// The token-budget feature's rules: the context window an agent's model is measured against, the share kept for
// the reply (the reserve), the prompt budget left, and the measurement of a prompt, anchored on the provider's
// last reported usage when nothing since makes it stale. Pure functions; the plugin gathers their inputs.
import { messageTokens, usageTokens } from "./estimate.mjs";

/** The text of the notice sent once per agent whose model's window is unknown and no window is assumed. */
export function unknownWindowText(agentName, model) {
  return `The context window of ${model} is unknown and no window is assumed, so ${agentName}'s context is not compacted automatically. Set the model's context window, or the token-budget feature's assumed context window.`;
}

/**
 * The window to measure against: the model's own, else the assumed one, else none.
 * @param {{ declared: number | null | undefined, assumed: number | null | undefined }} input
 * @returns {{ window: number | null, source: "model" | "assumed" | "unknown" }}
 */
export function windowOf({ declared, assumed }) {
  if (Number.isInteger(declared) && declared > 0) return { window: declared, source: "model" };
  if (Number.isInteger(assumed) && assumed > 0) return { window: assumed, source: "assumed" };
  return { window: null, source: "unknown" };
}

/**
 * The tokens kept free for the reply: the model's output limit (or the whole window when it declares none), capped by
 * `reserveMaxTokens` and by `reserveMaxPercent` of the window.
 * @param {{ window: number, outputLimit?: number | null, reserveMaxTokens?: number | null, reserveMaxPercent: number }} input
 * @returns {number}
 */
export function reserveOf({ window, outputLimit, reserveMaxTokens, reserveMaxPercent }) {
  const output = Number.isInteger(outputLimit) && outputLimit > 0 ? outputLimit : window;
  const cap = reserveMaxTokens === null || reserveMaxTokens === undefined ? Infinity : reserveMaxTokens;
  return Math.max(0, Math.min(output, cap, Math.floor((window * reserveMaxPercent) / 100)));
}

/**
 * The room a prompt of `measured` tokens leaves in a window for the reply: null when the window is unknown, never
 * less than 0.
 * @param {{ window: number | null, measured: number }} input
 * @returns {number | null}
 */
export function roomOf({ window, measured }) {
  return window === null || window === undefined ? null : Math.max(0, window - measured);
}

/**
 * The window, reserve, and prompt budget of one model for one agent's options.
 * @param {{ declared?: number | null, outputLimit?: number | null, options: { assumedContextWindow: number | null, reserveMaxTokens: number | null, reserveMaxPercent: number } }} input
 * @returns {{ window: number | null, source: string, reserve: number, budget: number | null }}
 */
export function limitsOf({ declared, outputLimit, options }) {
  const { window, source } = windowOf({ declared, assumed: options.assumedContextWindow });
  if (window === null) return { window: null, source, reserve: 0, budget: null };
  const reserve = reserveOf({ window, outputLimit, reserveMaxTokens: options.reserveMaxTokens, reserveMaxPercent: options.reserveMaxPercent });
  return { window, source, reserve, budget: Math.max(0, window - reserve) };
}

/**
 * The measurement of a prompt: each surface node priced, then the total, anchored on the provider's usage of the
 * newest answered request when `anchor` names it (its index in `nodes`), else a full estimate.
 * @param {{ nodes: { seq: number, message: object | null }[], toolsTokens: number, entering?: object[], estimator: string,
 *   anchor?: { index: number, usage: object } | null }} input
 * @returns {{ measured: number, anchor: "usage" | "estimate", nodes: { seq: number, tokens: number }[], entering: number, tools: number }}
 */
export function measure({ nodes, toolsTokens, entering = [], estimator, anchor = null }) {
  const priced = nodes.map((node) => ({ seq: node.seq, tokens: node.message ? messageTokens(node.message, estimator) : 0 }));
  let enteringTokens = 0;
  for (const message of entering) enteringTokens += messageTokens(message, estimator);
  const used = anchor ? usageTokens(anchor.usage) : null;
  if (anchor && used !== null && anchor.index >= 0 && anchor.index < priced.length) {
    let after = 0;
    for (let index = anchor.index + 1; index < priced.length; index += 1) after += priced[index].tokens;
    return { measured: used + after + enteringTokens, anchor: "usage", nodes: priced, entering: enteringTokens, tools: toolsTokens };
  }
  let total = toolsTokens + enteringTokens;
  for (const node of priced) total += node.tokens;
  return { measured: total, anchor: "estimate", nodes: priced, entering: enteringTokens, tools: toolsTokens };
}

/**
 * Whether the provider's usage of an answer still prices the prompt: the answer is on the surface, nothing was
 * replaced after it, and the request's route and tools are those of the request about to be sent.
 * @param {{ anchorSeq: number, lastReplaceSeq: number, anchorHeader: object | null, currentHeader: object | null }} input
 * @returns {boolean}
 */
export function anchorHolds({ anchorSeq, lastReplaceSeq, anchorHeader, currentHeader }) {
  if (anchorSeq <= lastReplaceSeq) return false;
  if (!anchorHeader || !currentHeader) return false;
  return sameRoute(anchorHeader, currentHeader);
}

/**
 * Whether two request headers send to the same model with the same tools.
 * @param {{ config?: { provider?: string, model?: string }, tools?: unknown[] }} a
 * @param {{ config?: { provider?: string, model?: string }, tools?: unknown[] }} b
 * @returns {boolean}
 */
export function sameRoute(a, b) {
  return a?.config?.provider === b?.config?.provider && a?.config?.model === b?.config?.model && JSON.stringify(a?.tools ?? []) === JSON.stringify(b?.tools ?? []);
}
