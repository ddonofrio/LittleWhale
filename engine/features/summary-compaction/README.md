# summary-compaction

## What it does

Condenses the older part of an agent's conversation into one summary written by a model call. The request after it is the system prompt, one summary message, and the verbatim tail; nothing of the summarized span stays. A second summary merges the first. The summary is written in one of three styles: DeepSeek Harness's (the conversation replayed, then the directive), Kilo Code's, or Unsloth Studio's (one rendered transcript, with long tool results cut). A long span can be summarized in chunks (map-reduce, or fold: one call after another, each carrying the summary so far). A summary that fails fails the compaction, ends with Kilo Code's words after one retry, or is retried with twice the tokens and then the span is dropped, after which that model is not asked again for automatic compactions of that agent. An empty summary never lands.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `summaryStyle` | select, per agent | `deepseek`, `kilo`, `unsloth` | unsloth | deepseek | kilo | unsloth |
| `summaryModel` | text, per agent | empty: the agent's own model; `<provider id>/<model id>` | empty | empty | empty | empty |
| `summaryMaxTokens` | number, per agent | 256 to 1,000,000, or no limit (the model's own output limit) | 4096 | 8192 | no limit | 4096 |
| `summaryScaleToBudget` | toggle, per agent | on: a quarter of the budget, from 1024 to the set number | on | off | off | on |
| `summaryChunking` | select, per agent, for kilo and unsloth | `none`, `mapReduce`, `fold` | fold | none | mapReduce | fold |
| `summaryFailure` | select, per agent | `error`, `retryThenError`, `evict` | evict | error | retryThenError | evict |

A `summaryModel` must name a provider of the harness; for a provider without a model catalog it must also be a model one of the harness's agents uses, or the definition does not compile. Use it with `compactionStrategy` `summary` (or `by-provider`), and mount verbatim-tail for the tail.

Behaviors: `one-summary-then-tail`, `merges-prior-summary`, `deepseek-prefix`, `transcript-caps`, `unsloth-ack`, `span-boundaries`, `turn-in-progress`, `summary-model`, `chunking`, `failure-policies`, `empty-never-lands`, `payload-retry`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleSummary.run(agent, job)` to compaction-strategy. It takes the span from after the system prompt to where `littlewhaleTail` (verbatim-tail) starts the tail, or to the current turn without it; when the tail would leave nothing to summarize, the tail is only the current message, and when the turn in progress fills the prompt by itself, its work is summarized too ([rules.mjs](rules.mjs) `turnSpan`). It calls the model as a side request ([`side-request.mjs`](../../runtime/side-request.mjs)) with purpose `compaction`, so while the provider is away the compaction waits and `summaryFailure` is not used, in the style's texts ([texts.mjs](texts.mjs)) and transcript ([rules.mjs](rules.mjs)), with thinking off wherever the route lets a request turn it off, in every style and preset: the route's own `off` (or `none`) effort when the adapter lists one for the model, and on a local server the chat-template argument `enable_thinking: false` through the gateway's request fields. The template argument is set after the rest of the `llm/stream` waterfall, so the reasoning feature's thinking default, set for every request, does not turn it back on; a reasoning model's thought then does not use up the summary's cap. A payload-limit error is retried without tool results and media, with Kilo Code's notice first. Each attempt of a call keeps Unsloth Studio's time-outs ([rules.mjs](rules.mjs) `summaryWatchdog`): the first chunk within 300 s (longer for a prompt past 15,000 tokens, at 50 tokens a second), no more than 120 s between two chunks, and the total from the first chunk within 600 s (longer for a cap past 1,200 tokens, at 2 tokens a second); a time-out is a failure of kind `timeout`. Under `evict`, a model whose summary failed is recorded as `blocked` and folded into a session projection (`littlewhaleSummaryBlocked`), so a session a restarted node continues keeps its blocks. The summary lands as DeepSeek Harness does it: `compaction/start`, `compaction/summary`, a `user/message` with a compact-checkpoint source replacing the span, `compaction/end`; the span is checked unchanged before it lands. When `evict` drops the span instead, the bracket ends with the summary's failure as its error, and the drop follows outside it. The summary ends with what is kept word for word from the span: the instructions [instruction-pins](../instruction-pins/README.md) pinned in it, and, when the turn in progress was summarized, the message that opened it; a later summary keeps what an earlier one kept. An `evict` drop leaves that message where it is. The Unsloth style's acknowledgement is added when the request is built ([transforms.mjs](transforms.mjs)) and priced by the token budget.

## What it took from which project

The deepseek style's directive, preamble, tags, and transaction are DeepSeek Harness's (MIT) compaction-basic. The kilo style's system prompt, template, update prompt, chunk prompts, map-reduce constants (60% chunks, three at once, depth three, 2048-token chunk replies), payload notice, and failure texts are Kilo Code's (MIT, commit 7c44bcc). The unsloth style's system prompt, transcript, header, acknowledgement, caps (12,000 characters a message, 3000 a tool result), fold (at most eight calls), reply cap, and time-out are Unsloth Studio's (AGPL-3.0, commit 2453070) `cloud_compaction.py`.

## Limits

- The summary is LittleWhale's own port of each project's summarizer; DeepSeek Harness's compaction-basic instance is not mounted.
- The idle time-out counts the stream's chunks as DeepSeek Harness's adapter delivers them; the keep-alives llama.cpp sends while it reads a long prompt are not seen, so they do not extend the wait for the first chunk.
- Thinking is turned off only where the route allows it: a cloud route whose adapter lists no `off` effort for the model, and that does not take chat-template arguments, still thinks.
- pi-ai lowers a summary call's reply limit to `window − its estimate − 4096`; on a small window a summary may be cut by that, and `evict` then drops the span.
- The acknowledgement needs a Chat Completions route.
