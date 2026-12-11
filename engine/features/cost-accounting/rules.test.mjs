import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogModelPrices } from "../../runtime/dsh.mjs";
import feature, { definitionPrices } from "./feature.mjs";
import {
  addTotals, foldCosts, noTotals, priceCost, priceOf, providerCost, providerTokens, RECORD, requestRecord, runCost, runtimeTokens, subtractTotals,
} from "./rules.mjs";

const route = { provider: "openrouter", model: "qwen/qwen3-8b" };

test("an OpenAI usage loses its cached tokens from the input and its reasoning from the output", () => {
  assert.deepEqual(providerTokens({ prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 600 }, completion_tokens_details: { reasoning_tokens: 20 } }), {
    input: 400, cacheRead: 600, cacheWrite: 0, output: 30, reasoning: 20,
  });
  assert.deepEqual(providerTokens({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 10, cache_write_tokens: 30 } }), {
    input: 60, cacheRead: 10, cacheWrite: 30, output: 5, reasoning: 0,
  });
});

test("an Anthropic usage keeps its uncached input and reads cache writes", () => {
  assert.deepEqual(providerTokens({ input_tokens: 12, cache_read_input_tokens: 400, cache_creation_input_tokens: 90, output_tokens: 7 }), {
    input: 12, cacheRead: 400, cacheWrite: 90, output: 7, reasoning: 0,
  });
});

test("a Gemini usage loses cached content from the prompt and counts thoughts as reasoning", () => {
  assert.deepEqual(providerTokens({ promptTokenCount: 500, cachedContentTokenCount: 100, candidatesTokenCount: 40, thoughtsTokenCount: 9 }), {
    input: 400, cacheRead: 100, cacheWrite: 0, output: 40, reasoning: 9,
  });
});

test("a usage with no count is none", () => {
  assert.equal(providerTokens(null), null);
  assert.equal(providerTokens({ total_tokens: 4 }), null);
});

test("the runtime's count is uncached already and loses only the reasoning it names", () => {
  assert.deepEqual(runtimeTokens({ inputTokens: 40, outputTokens: 9, cacheReadTokens: 3, reasoningTokens: 4 }), { input: 40, cacheRead: 3, cacheWrite: 0, output: 5, reasoning: 4 });
  assert.equal(runtimeTokens(undefined), null);
});

test("OpenRouter's cost is the bill, and with the user's own key the upstream cost is added", () => {
  assert.equal(providerCost({ cost: 0.25 }), 0.25);
  assert.equal(providerCost({ cost: "0.5" }), 0.5);
  assert.equal(providerCost({ cost: 0.01, cost_details: { upstream_inference_cost: 0.2 } }), 0.21000000000000002);
  assert.equal(providerCost({ cost: 0.3, cost_details: { upstream_inference_cost: 0.2 } }), 0.3);
  assert.equal(providerCost({ prompt_tokens: 3 }), undefined);
});

test("a price is per million tokens, with reasoning at the output price and a missing kind free", () => {
  const tokens = { input: 1_000_000, cacheRead: 500_000, cacheWrite: 0, output: 250_000, reasoning: 250_000 };
  assert.equal(priceCost(tokens, { input: 1, output: 2, cacheRead: 0.1 }), 1 + 0.05 + 1);
  assert.equal(priceCost(tokens, {}), 0);
});

test("the definition's price wins over the catalog's", () => {
  const catalog = () => ({ input: 9, output: 9 });
  assert.deepEqual(priceOf(route, { prices: { openrouter: { "qwen/qwen3-8b": { input: 1 } } }, catalog }), { price: { input: 1 }, from: "definition" });
  assert.deepEqual(priceOf(route, { prices: {}, catalog }), { price: { input: 9, output: 9 }, from: "catalog" });
  assert.equal(priceOf(route, { prices: {}, catalog: () => undefined }), null);
});

test("a request records the provider's split and cost first", () => {
  const record = requestRecord({
    mode: "tokens-and-price", route, reported: { prompt_tokens: 1000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 600 }, cost: 0.5 },
    counted: { inputTokens: 1, outputTokens: 1 }, price: { price: { input: 1 }, from: "definition" }, at: { turn: 1, step: 2, purpose: null },
  });
  assert.deepEqual(record, {
    kind: "request", turn: 1, step: 2, purpose: null, provider: "openrouter", model: "qwen/qwen3-8b",
    tokens: { input: 400, cacheRead: 600, cacheWrite: 0, output: 0, reasoning: 0 }, counted: "provider", cost: 0.5, costFrom: "provider",
  });
});

test("a request the provider did not report is counted by the runtime, else estimated, else nothing", () => {
  const price = { price: { input: 1, output: 2 }, from: "catalog" };
  const runtime = requestRecord({ mode: "tokens-and-price", route, reported: null, counted: { inputTokens: 1_000_000, outputTokens: 0 }, price });
  assert.deepEqual([runtime.counted, runtime.tokens.input, runtime.cost, runtime.costFrom], ["runtime", 1_000_000, 1, "catalog"]);
  const estimated = requestRecord({ mode: "tokens-and-price", route, reported: { total_tokens: 0 }, counted: { inputTokens: 0, outputTokens: 0 }, estimate: { input: 30, output: 4 }, price: null });
  assert.deepEqual([estimated.counted, estimated.tokens, estimated.cost, estimated.costFrom], ["estimate", { input: 30, cacheRead: 0, cacheWrite: 0, output: 4, reasoning: 0 }, 0, "unpriced"]);
  const none = requestRecord({ mode: "tokens", route, reported: null, counted: null, price });
  assert.deepEqual([none.counted, none.cost, none.costFrom], ["none", null, null]);
});

test("totals add requests and carried totals, and name each unpriced model once", () => {
  const a = requestRecord({ mode: "tokens-and-price", route, reported: { prompt_tokens: 10, completion_tokens: 2 }, counted: null, price: null });
  const b = requestRecord({ mode: "tokens-and-price", route: { provider: "x", model: "y" }, reported: { prompt_tokens: 5, completion_tokens: 1, cost: 0.1 }, counted: null, price: null });
  let totals = addTotals(addTotals(addTotals(noTotals(), a), a), b);
  assert.deepEqual(totals, { requests: 3, tokens: { input: 25, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 0 }, cost: 0.1, unpriced: ["openrouter/qwen/qwen3-8b"], estimated: 0 });
  totals = addTotals(totals, totals);
  assert.equal(totals.requests, 6);
  assert.deepEqual(subtractTotals(totals, { requests: 3, tokens: { input: 25 }, cost: 0.1, unpriced: [], estimated: 0 }).tokens.input, 25);
  assert.deepEqual(addTotals(noTotals(false), requestRecord({ mode: "tokens", route, reported: { prompt_tokens: 1 }, counted: null, price: null })).cost, null);
});

test("a session's fold keeps its own requests and each child's share apart", () => {
  const request = { type: RECORD, data: requestRecord({ mode: "tokens-and-price", route, reported: { prompt_tokens: 10, completion_tokens: 0, cost: 1 }, counted: null, price: null }) };
  const child = { type: RECORD, data: { kind: "child", child: "s-2", added: { requests: 2, tokens: { input: 5, cacheRead: 0, cacheWrite: 0, output: 1, reasoning: 0 }, cost: 2, unpriced: [], estimated: 0 } } };
  const folded = foldCosts([request, { type: "turn/end", data: {} }, child, child]);
  assert.equal(folded.own.cost, 1);
  assert.equal(folded.children["s-2"].cost, 4);
  assert.equal(folded.total.cost, 5);
  assert.equal(folded.total.requests, 5);
  assert.equal(runCost([{ type: "turn/start", data: {} }]), null);
  assert.equal(runCost([request, child]).cost, 3);
});

test("compile gives the plugin the definition's prices by route, and each route's provider kind", () => {
  const definition = {
    providers: [{ id: "or", kind: "openrouter" }, { id: "local", kind: "ollama" }],
    agents: [{ models: [{ providerId: "or", modelId: "m", price: { input: 1 } }, { providerId: "local", modelId: "q" }] }],
  };
  assert.deepEqual(definitionPrices(definition, { or: "openrouter", local: "lw-local" }), { prices: { openrouter: { m: { input: 1 } } }, kinds: { openrouter: "openrouter", "lw-local": "ollama" } });
  const out = feature.compile({ definition, options: { costAccounting: "tokens", childCostToParent: false }, routes: { or: "openrouter", local: "lw-local" } });
  assert.equal(out.root[0].config.mode, "tokens");
  assert.equal(out.root[0].config.childToParent, false);
});

test("the runtime's catalog prices a model it lists, and knows no provider it does not", () => {
  const prices = catalogModelPrices("openrouter");
  if (prices) {
    const [, price] = [...prices.entries()].find(([, value]) => value.input !== undefined) ?? [];
    assert.equal(typeof price?.input, "number");
  }
  assert.equal(catalogModelPrices("no-such-provider"), null);
  assert.equal(catalogModelPrices("../etc"), null);
});
