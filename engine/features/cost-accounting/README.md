# cost-accounting

## What it does

Records the tokens and the cost of every model request of every agent, and sums them per turn, per agent's session, and per node. A subagent's cost is carried to the agent that launched it when its turn ends. The tokens come from what the provider reported, else from the runtime's own count, else from the token budget's estimate; the cost is the provider's own figure, else the tokens at the model's price, else nothing, and the model is then named as unpriced.

## How to use it

| Option | Kind | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|
| `costAccounting` | select: `tokens`, `tokens-and-price` | tokens-and-price | tokens | tokens-and-price | tokens |
| `childCostToParent` | toggle | on | off | on | off |

```js
options: { "cost-accounting": { costAccounting: "tokens-and-price", childCostToParent: true } }
agents: [{ id: "lead", models: [{ providerId: "local", modelId: "qwen3:8b", price: { input: 0, output: 0 } }], … }]
```

A model's `price` in the definition (US dollars per million tokens: `input`, `output`, `cacheRead`, `cacheWrite`) comes before the runtime's catalog. A client reads the results in `answer.cost`, `node.command("cost")`, and each session's `cost` in `engine.sessions()`; [api.md](../../docs/api.md#cost) gives their shapes and what is counted when a provider reports nothing.

Behaviors: `cache-split` (1000 prompt tokens, 600 from the cache, are 400 input and 600 cache reads), `provider-cost` (the provider's cost wins over the price), `price-cost` (a million input tokens at 1 dollar cost 1 dollar), `child-once` (a subagent's cost is added once to its parent's turn and to the node), `unpriced` (no price: 0, named), `unreported` (no usage reported: the runtime's count, else the estimate, and the record says which).

## How it works

[`rules.mjs`](rules.mjs) holds the split, the cost, and the folds as plain functions:

- `providerTokens` reads the provider's own usage: OpenAI's (`prompt_tokens` holds cached and cache-written tokens, `completion_tokens` holds reasoning), Anthropic's (`input_tokens` is uncached), Gemini's (`usageMetadata`). `runtimeTokens` reads DeepSeek Harness's `TokenUsage`, whose input is uncached already.
- `providerCost` reads OpenRouter's `cost`, adding `cost_details.upstream_inference_cost` for a request on the user's own key, as Kilo Code does.
- `priceCost` prices each kind per million tokens, reasoning at the output price; `priceOf` takes the definition's price for the route and model, else the catalog's (`catalogModelPrices` in [`runtime/dsh.mjs`](../../runtime/dsh.mjs): pi-ai's bundled model catalog for the provider's kind; nothing is fetched).
- `requestRecord`, `foldCosts`, `applyCost`, `runCost`, `addTotals`, `subtractTotals` make and sum the records.

[`plugin.mjs`](plugin.mjs), at the root, wraps every `llm/stream`. It gives the request an id, which reaches the gateway as the request field `usageId` (set in `llm-pi-ai/request-headers`, matched by the session, purpose, route, and model the adapter hands that hook, oldest first). When the answer has been read, it holds the answer's `finish` chunk, asks the host for the gateway's report of that id (bridge request `usage`, [`host/exchanges.mjs`](../../host/exchanges.mjs), which waits up to two seconds for a report not yet in), and appends the record `plugin:littlewhale/cost-accounting` `{ kind: "request" }` to the session, so the record comes before the answer it counts. A session's records fold into the session projection `littlewhaleCostAccounting`, which a continued session restores. On a subagent's `turn/end`, it appends to the parent's log `{ kind: "child", child, added, inParent }` with what the child and its subagents used since it last ended. The command `cost` answers the live sessions' totals and the node's.

The host reads `answer.cost` from the run's records ([`host/answer.mjs`](../../host/answer.mjs)) and a closed session's from its log ([`features/session-store/rules.mjs`](../session-store/rules.mjs) `describeSession`).

The token-budget feature's `price` gives the estimate of a request nobody counted; this feature measures nothing itself.

## What it took from which project

- Kilo Code (commit 7c44bcc, MIT): the token split and the price formula with reasoning at the output price (`session/session.ts` `getUsage`), the provider-reported cost first and OpenRouter's BYOK sum (`kilocode/session/index.ts` `providerCost`), a child's cost added to its parent (`kilocode/session/cost-propagation.ts`), here as the delta since its last end. Kilo Code's hourly models.dev fetch is replaced by the catalog DeepSeek Harness bundles.
- DeepSeek Harness (MIT): the runtime's `TokenUsage` and pi-ai's model catalog prices.
- Unsloth Studio: usage in the stream only, which is what `tokens` reproduces.

## Limits

- A provider whose answer the gateway does not parse (Anthropic, Gemini, OpenAI Responses streams) is counted from the runtime's count, which carries no reasoning split and no reported cost.
- Two requests of one session with the same purpose, route, and model whose headers are built in the other order swap ids; their records swap provider reports.
- A request the runtime stopped before it reached the gateway waits up to two seconds for a report that never comes, and is then counted from the runtime.
- A subagent whose parent is no longer live when its turn ends is not carried to it; its own log keeps its cost.
- A tiered price (a model that costs more past 200,000 tokens) is not read; the catalog's base price is used.
