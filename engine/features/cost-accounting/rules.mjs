// The cost-accounting feature's rules, as plain functions: the tokens one model request used, split as Kilo Code
// splits them (uncached input, cache reads, cache writes, output without reasoning, reasoning), from what the
// provider reported or, failing that, from the runtime's own count; the cost of those tokens, the provider's own
// figure first, then the model's price; and the totals of a session, a turn, and a node folded from the records the
// plugin writes. Nothing here reads a file or a session. Ported in part from Kilo Code (`session/session.ts`
// `getUsage`, `kilocode/session/index.ts` `providerCost`; commit 7c44bcc, MIT).

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/cost-accounting";

/** The request field that matches a model request with the gateway's summary of it (host/exchanges.mjs). */
export { EXCHANGE_FIELD as USAGE_FIELD } from "../../host/exchanges.mjs";

/** Tokens a price is quoted for: one million, as pi-ai's catalog and Kilo Code's models.dev quote them. */
export const PRICE_UNIT = 1_000_000;

/** The token kinds a record splits a request into, in the order shown. */
export const TOKEN_KINDS = ["input", "cacheRead", "cacheWrite", "output", "reasoning"];

/** A count that is a finite number of 0 or more, else 0 (Kilo Code's `safe`). */
function safe(value) {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0 ? number : 0;
}

/** A number, or undefined when the value is none (Kilo Code's `num`). */
function num(value) {
  if (value === undefined || value === null || value === "") return undefined;
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : undefined;
}

/**
 * Empty token counts.
 * @returns {{ input: number, cacheRead: number, cacheWrite: number, output: number, reasoning: number }}
 */
export function noTokens() {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 };
}

/**
 * The tokens of a provider's own usage report, split. OpenAI's Chat Completions and Responses, Anthropic's
 * Messages, and Gemini's `usageMetadata` are read; the prompt count of a format that includes cached tokens in it
 * loses them, and the answer count loses the reasoning tokens counted in it.
 * @param {object | null | undefined} usage  the provider's `usage` (or `usageMetadata`) as it came
 * @returns {{ input: number, cacheRead: number, cacheWrite: number, output: number, reasoning: number } | null}  null when
 *   the report holds no count
 */
export function providerTokens(usage) {
  if (!usage || typeof usage !== "object") return null;
  // Gemini: the prompt count includes cached content; candidates exclude thoughts.
  if ("promptTokenCount" in usage || "candidatesTokenCount" in usage) {
    const cacheRead = safe(usage.cachedContentTokenCount);
    return { input: safe(safe(usage.promptTokenCount) - cacheRead), cacheRead, cacheWrite: 0, output: safe(usage.candidatesTokenCount), reasoning: safe(usage.thoughtsTokenCount) };
  }
  // Anthropic: input_tokens is uncached already; cache reads and writes come apart.
  if ("input_tokens" in usage && ("cache_read_input_tokens" in usage || "cache_creation_input_tokens" in usage || !("output_tokens_details" in usage))) {
    return {
      input: safe(usage.input_tokens),
      cacheRead: safe(usage.cache_read_input_tokens),
      cacheWrite: safe(usage.cache_creation_input_tokens),
      output: safe(usage.output_tokens),
      reasoning: 0,
    };
  }
  // OpenAI (Chat Completions `prompt_tokens`, Responses `input_tokens`): the prompt includes cached tokens, the
  // answer includes reasoning.
  const prompt = num(usage.prompt_tokens) ?? num(usage.input_tokens);
  const answer = num(usage.completion_tokens) ?? num(usage.output_tokens);
  if (prompt === undefined && answer === undefined) return null;
  const promptDetails = usage.prompt_tokens_details ?? usage.input_tokens_details ?? {};
  const answerDetails = usage.completion_tokens_details ?? usage.output_tokens_details ?? {};
  const cacheRead = safe(promptDetails.cached_tokens);
  const cacheWrite = safe(promptDetails.cache_write_tokens);
  const reasoning = safe(answerDetails.reasoning_tokens);
  return { input: safe(safe(prompt) - cacheRead - cacheWrite), cacheRead, cacheWrite, output: safe(safe(answer) - reasoning), reasoning };
}

/**
 * The tokens of the runtime's own count of a request (DeepSeek Harness's `TokenUsage`), split. Its input is
 * uncached already, and its output holds reasoning unless `reasoningTokens` says how much.
 * @param {{ inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, cacheWriteTokens?: number, reasoningTokens?: number } | null | undefined} usage
 * @returns {{ input: number, cacheRead: number, cacheWrite: number, output: number, reasoning: number } | null}
 */
export function runtimeTokens(usage) {
  if (!usage || typeof usage !== "object") return null;
  const reasoning = safe(usage.reasoningTokens);
  return { input: safe(usage.inputTokens), cacheRead: safe(usage.cacheReadTokens), cacheWrite: safe(usage.cacheWriteTokens), output: safe(safe(usage.outputTokens) - reasoning), reasoning };
}

/** Whether a split counts nothing at all. */
export function isEmpty(tokens) {
  return !tokens || TOKEN_KINDS.every((kind) => !tokens[kind]);
}

/**
 * The cost a provider reported for a request, in US dollars, or undefined when it reported none. OpenRouter's
 * `cost` is what the account is billed; a request that went through the user's own key (BYOK) is billed the
 * upstream inference cost besides, so the sum is the spend, as Kilo Code reads it.
 * @param {object | null | undefined} usage  the provider's usage as it came
 * @returns {number | undefined}
 */
export function providerCost(usage) {
  if (!usage || typeof usage !== "object") return undefined;
  const regular = num(usage.cost);
  const upstream = num(usage.cost_details?.upstream_inference_cost);
  if (upstream !== undefined && upstream > (regular ?? -Infinity)) return safe(upstream + (regular ?? 0));
  if (regular !== undefined) return safe(regular);
  return undefined;
}

/**
 * What tokens cost at a price, in US dollars: each kind at its price per million; reasoning at the output price, as
 * Kilo Code charges it. A kind the price leaves out costs nothing.
 * @param {{ input: number, cacheRead: number, cacheWrite: number, output: number, reasoning: number }} tokens
 * @param {{ input?: number, output?: number, cacheRead?: number, cacheWrite?: number }} price
 * @returns {number}
 */
export function priceCost(tokens, price) {
  const rate = (field) => safe(price?.[field]);
  const total = tokens.input * rate("input") + tokens.output * rate("output") + tokens.reasoning * rate("output") + tokens.cacheRead * rate("cacheRead") + tokens.cacheWrite * rate("cacheWrite");
  return total / PRICE_UNIT;
}

/**
 * The price of one model of a route: the definition's for it, else the catalog's.
 * @param {{ provider: string, model: string }} route  the runtime's route and model id
 * @param {{ prices: Record<string, Record<string, object>>, catalog: (route: string, model: string) => object | null | undefined }} source
 *   `prices`: the definition's, by runtime route then model id
 * @returns {{ price: object, from: "definition" | "catalog" } | null}
 */
export function priceOf(route, { prices = {}, catalog = () => null }) {
  const own = prices[route.provider]?.[route.model];
  if (own) return { price: own, from: "definition" };
  const listed = catalog(route.provider, route.model);
  return listed ? { price: listed, from: "catalog" } : null;
}

/**
 * The record of one model request.
 * @param {object} input
 * @param {"tokens" | "tokens-and-price"} input.mode  the feature's `costAccounting`
 * @param {{ provider: string, model: string }} input.route
 * @param {object | null} input.reported  the provider's usage as it came, or null when it reported none
 * @param {object | null} input.counted  the runtime's own count (`TokenUsage`), or null
 * @param {{ input: number, output: number } | null} [input.estimate]  the token budget's estimate of the prompt and the
 *   answer, for a request neither the provider nor the runtime counted
 * @param {{ price: object, from: string } | null} input.price
 * @param {{ turn?: number | null, step?: number | null, purpose?: string | null }} [input.at]
 * @returns {object}  the record's data: `{ kind: "request", turn, step, purpose, provider, model, tokens, counted, cost, costFrom }`
 */
export function requestRecord({ mode, route, reported, counted, estimate = null, price, at = {} }) {
  let tokens = providerTokens(reported);
  let source = "provider";
  if (!tokens || isEmpty(tokens)) {
    const own = runtimeTokens(counted);
    if (own && !isEmpty(own)) {
      tokens = own;
      source = "runtime";
    } else if (estimate) {
      tokens = { ...noTokens(), input: safe(estimate.input), output: safe(estimate.output) };
      source = "estimate";
    } else {
      tokens = noTokens();
      source = "none";
    }
  }
  const record = { kind: "request", turn: at.turn ?? null, step: at.step ?? null, purpose: at.purpose ?? null, provider: route.provider, model: route.model, tokens, counted: source };
  if (mode !== "tokens-and-price") return { ...record, cost: null, costFrom: null };
  const reportedCost = providerCost(reported);
  if (reportedCost !== undefined) return { ...record, cost: reportedCost, costFrom: "provider" };
  if (price) return { ...record, cost: priceCost(tokens, price.price), costFrom: price.from };
  return { ...record, cost: 0, costFrom: "unpriced" };
}

/**
 * Empty totals.
 * @param {boolean} priced  whether costs are counted (`tokens-and-price`)
 * @returns {{ requests: number, tokens: object, cost: number | null, unpriced: string[], estimated: number }}
 */
export function noTotals(priced = true) {
  return { requests: 0, tokens: noTokens(), cost: priced ? 0 : null, unpriced: [], estimated: 0 };
}

/**
 * Totals with one more request record, or with another set of totals, added.
 * @param {object} totals
 * @param {object} more  a request record, or totals
 * @returns {object}  new totals
 */
export function addTotals(totals, more) {
  const isRecord = more.kind === "request";
  const next = {
    requests: totals.requests + (isRecord ? 1 : more.requests ?? 0),
    tokens: Object.fromEntries(TOKEN_KINDS.map((kind) => [kind, (totals.tokens?.[kind] ?? 0) + (more.tokens?.[kind] ?? 0)])),
    cost: totals.cost === null && more.cost === null ? null : (totals.cost ?? 0) + (more.cost ?? 0),
    unpriced: [...totals.unpriced],
    estimated: totals.estimated + (isRecord ? (more.counted === "estimate" || more.counted === "none" ? 1 : 0) : more.estimated ?? 0),
  };
  const unpriced = isRecord ? (more.costFrom === "unpriced" ? [`${more.provider}/${more.model}`] : []) : more.unpriced ?? [];
  for (const name of unpriced) if (!next.unpriced.includes(name)) next.unpriced.push(name);
  return next;
}

/**
 * Totals less other totals, for what a child added since it was last carried to its parent. Never below zero.
 * @param {object} totals
 * @param {object} less
 * @returns {object}
 */
export function subtractTotals(totals, less) {
  return {
    requests: Math.max(0, totals.requests - (less?.requests ?? 0)),
    tokens: Object.fromEntries(TOKEN_KINDS.map((kind) => [kind, Math.max(0, (totals.tokens?.[kind] ?? 0) - (less?.tokens?.[kind] ?? 0))])),
    cost: totals.cost === null ? null : Math.max(0, totals.cost - (less?.cost ?? 0)),
    unpriced: totals.unpriced.filter((name) => !(less?.unpriced ?? []).includes(name)),
    estimated: Math.max(0, totals.estimated - (less?.estimated ?? 0)),
  };
}

/** Whether totals count nothing. */
export function isNothing(totals) {
  return totals.requests === 0 && !totals.cost && TOKEN_KINDS.every((kind) => !totals.tokens[kind]) && !totals.unpriced.length;
}

/**
 * A session's costs folded from its log's records: its own requests (`own`), what each child carried to it
 * (`children`), its own and what its children carried into it (`total`, which leaves out a child carried with
 * `inParent: false`), and everything it and its descendants used (`all`).
 * @param {{ type: string, data: any }[]} events
 * @param {boolean} [priced]
 * @returns {{ own: object, children: Record<string, object>, total: object, all: object }}
 */
export function foldCosts(events, priced = true) {
  let state = emptyFold(priced);
  for (const event of events) state = applyCost(state, event);
  return state;
}

/**
 * An empty fold, as `foldCosts` starts.
 * @param {boolean} [priced]
 */
export function emptyFold(priced = true) {
  return { own: noTotals(priced), children: {}, total: noTotals(priced), all: noTotals(priced) };
}

/**
 * A fold with one more log event applied: a request record adds to `own`, a child record to that child's share.
 * @param {{ own: object, children: Record<string, object>, total: object, all: object }} state
 * @param {{ type: string, data: any }} event
 * @returns {{ own: object, children: Record<string, object>, total: object, all: object }}
 */
export function applyCost(state, event) {
  if (event?.type !== RECORD) return state;
  const data = event.data;
  const all = state.all ?? state.total;
  if (data?.kind === "request") return { ...state, own: addTotals(state.own, data), total: addTotals(state.total, data), all: addTotals(all, data) };
  if (data?.kind === "child" && typeof data.child === "string" && data.added) {
    const before = state.children[data.child] ?? noTotals(state.own.cost !== null);
    return {
      ...state,
      children: { ...state.children, [data.child]: addTotals(before, data.added) },
      total: data.inParent === false ? state.total : addTotals(state.total, data.added),
      all: addTotals(all, data.added),
    };
  }
  return state;
}

/**
 * The costs of one run of the lead, from its session's events of that run: its requests and what its children
 * carried into it (`childCostToParent`); null when the run has no record (the feature is not mounted, or no request
 * was made).
 * @param {{ type: string, data: any }[]} events
 * @returns {object | null}
 */
export function runCost(events) {
  const records = events.filter((event) => event?.type === RECORD && (event.data?.kind === "request" || (event.data?.kind === "child" && event.data.inParent !== false)));
  if (!records.length) return null;
  const priced = records.some((event) => (event.data.kind === "request" ? event.data.cost !== null : event.data.added?.cost !== null));
  const folded = foldCosts(records, priced);
  return { ...folded.total, own: folded.own, children: folded.children };
}
