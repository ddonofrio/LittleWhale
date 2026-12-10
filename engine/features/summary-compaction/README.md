# summary-compaction

## What it does

Condenses the older part of an agent's conversation into one summary written by a model call. The request after it is the system prompt, one summary message, and the verbatim tail; nothing of the summarized span stays. A second summary merges the first. The summary is written in one of three styles: DeepSeek Harness's (the conversation replayed, then the directive), Kilo Code's, or Unsloth Studio's (one rendered transcript, with long tool results cut). A long span can be summarized in chunks (map-reduce, or fold: one call after another, each carrying the summary so far). A summary that fails fails the compaction, ends with Kilo Code's words after one retry, or is retried with twice the tokens and then the span is dropped, after which that model is not asked again for automatic compactions of that agent. An empty summary never lands.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `summaryStyle` | select, per agent | `deepseek`, `kilo`, `unsloth` | unsloth | deepseek | kilo | unsloth |
| `summaryModel` | text, per agent | empty: the agent's own model; `<provider id>/<model id>` | empty | empty | empty | empty |
| `summaryMaxTokens` | number, per agent | 256 to 1,000,000, or no limit (the model's own output limit) | 2048 | 8192 | no limit | 4096 |
| `summaryScaleToBudget` | toggle, per agent | on: a quarter of the budget, from 1024 to the set number | on | off | off | on |
| `summaryChunking` | select, per agent, for kilo and unsloth | `none`, `mapReduce`, `fold` | fold | none | mapReduce | fold |
| `summaryFailure` | select, per agent | `error`, `retryThenError`, `evict` | evict | error | retryThenError | evict |

A `summaryModel` must name a provider of the harness; for a provider without a model catalog it must also be a model one of the harness's agents uses, or the definition does not compile. Use it with `compactionStrategy` `summary` (or `by-provider`), and mount verbatim-tail for the tail.

Behaviors: `one-summary-then-tail`, `merges-prior-summary`, `deepseek-prefix`, `transcript-caps`, `unsloth-ack`, `span-boundaries`, `summary-model`, `chunking`, `failure-policies`, `empty-never-lands`, `payload-retry`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleSummary.run(agent, job)` to compaction-strategy. It takes the span from after the system prompt to where `littlewhaleTail` (verbatim-tail) starts the tail, or to the current turn without it; when the tail would leave nothing to summarize, the tail is only the current message. It calls the model through `ctx.llm.stream` with purpose `compaction`, in the style's texts ([texts.mjs](texts.mjs)) and transcript ([rules.mjs](rules.mjs)), turning a local model's thinking off. A payload-limit error is retried without tool results and media, with Kilo Code's notice first. The summary lands as DeepSeek Harness does it: `compaction/start`, `compaction/summary`, a `user/message` with a compact-checkpoint source replacing the span, `compaction/end`; the span is checked unchanged before it lands. The Unsloth style's acknowledgement is added when the request is built ([transforms.mjs](transforms.mjs)) and priced by the token budget.

## What it took from which project

The deepseek style's directive, preamble, tags, and transaction are DeepSeek Harness's (MIT) compaction-basic. The kilo style's system prompt, template, update prompt, chunk prompts, map-reduce constants (60% chunks, three at once, depth three, 2048-token chunk replies), payload notice, and failure texts are Kilo Code's (MIT, commit 7c44bcc). The unsloth style's system prompt, transcript, header, acknowledgement, caps (12,000 characters a message, 3000 a tool result), fold (at most eight calls), reply cap, and time-out are Unsloth Studio's (AGPL-3.0, commit 2453070) `cloud_compaction.py`.

## Limits

- The summary is LittleWhale's own port of each project's summarizer; DeepSeek Harness's compaction-basic instance is not mounted, so the memory family's `compaction.compactIfNeeded` lookup finds nothing.
- Only Unsloth Studio's total time-out is applied to a summary call, not its idle time-out.
- The models blocked under `evict` are forgotten when the node restarts.
- pi-ai lowers a summary call's reply limit to `window − its estimate − 4096`; on a small window a summary may be cut by that, and `evict` then drops the span.
- The acknowledgement needs a Chat Completions route.
