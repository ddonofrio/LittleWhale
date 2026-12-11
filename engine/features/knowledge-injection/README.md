# knowledge-injection

## What it does

Before an agent answers a new message, gives it what its folder knows about the message without waiting for it to search:

- **matching passages**: the [knowledge index](../../tools/knowledge/README.md) is searched with the user's own text (attachments, pasted texts, and earlier blocks left out); the passages whose similarity reaches 0.70 go in, at most four, dropped from the tail until they fit the room left less 512 tokens. A passage found by words alone never qualifies, so this needs the definition's `embeddings` service. When none qualifies and the session has attached documents, their best passages go in instead;
- **whole documents**: when the session has attached documents ([attachments-in-context](../attachments-in-context/README.md)) and together they take at most `wholeDocumentMaxTokens` and the room left less 512, they go in whole, in order, instead of passages;
- **how**: as a `knowledge_search` call (id `rag_auto_` and 12 hex digits) and its result after the user's message, or as a `<retrieved_knowledge>` block before the user's text. A forged call can break a strict chat template, so by default it is a call only when the agent has `knowledge_search`.

Only a turn's first step injects. An injected exchange is in every later request that still holds its message, the same each time; it is never archived.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `knowledgeAutoInject` | select, per agent | `off`, `on`, `smallModels` (9B or less, or a size the model's id does not say) | smallModels | off | off | smallModels |
| `wholeDocumentMaxTokens` | number, per agent, when not off (advanced) | 0 (off) to 1,000,000 | 6000 | 0 | 0 | 6000 |
| `knowledgeInjection` | select, per agent, when not off (advanced) | `toolExchange`, `inline`, `toolWhenOffered` | toolWhenOffered | toolWhenOffered | toolWhenOffered | toolExchange |

A model's size is read from its id: `qwen3-4b` is 4B, `Llama-3.1-70B-Instruct` 70B, and a mixture of experts' active size (`-a3b`) is not its size. Whole documents go in under `smallModels` whatever the model's size, as in Unsloth Studio, where only `off` turns them off.

The inline block:

```
<retrieved_knowledge>
Passages from your folder that match this message, retrieved automatically and quoted verbatim. Use them if they answer it.
<chunk id="1" source="notes/whales.md" lines="1">
Blue whales sing at dawn.
</chunk>
</retrieved_knowledge>

<the user's message>
```

Behaviors: `small-model-injects`, `below-floor`, `large-model-skips`, `whole-documents`, `whole-documents-over-cap`, `not-archived`, `stable-exchange`.

## How it works

[plugin.mjs](plugin.mjs), at the root, hooks `agent/pre-step` after the inner handlers: at a turn's first step whose user message is entering, it decides what goes in ([rules.mjs](rules.mjs)). Inline, the block is written before the user's text in the message before it is logged, so every later request repeats it. As a tool exchange, the exchange cannot be a message the agent loop logs (a step's entering messages are user messages, and a request is built from the log and frozen), so it is recorded as `plugin:littlewhale/knowledge-injection` `{ kind: "exchange", callId, anchor, query, content, passages, whole }`, folded into a session projection (a session a restarted node continues keeps it), and kept as a file in the node's folder (`knowledge-injections/<call id>.json`); every request of the agent names the session's call ids in the `knowledgeInjection` request field, and the gateway transform ([transforms.mjs](transforms.mjs)) reads each file and puts the call and its result after the run of user messages that holds its anchor (the message's own first text), when the request still holds it. The token budget prices the exchanges a request holds. Every decision is recorded: `{ kind: "inline", … }`, or `{ kind: "skipped", reason }` with `model`, `no-query`, `no-match`, or `no-room`.

The room left comes from the token-budget feature when it is mounted; without it, nothing is trimmed and whole documents need only fit their cap.

## What it took from which project

Ported from Unsloth Studio (AGPL-3.0, commit 2453070): `core/inference/tools.py` (`build_rag_autoinject`: the 0.70 floor on similarity, four passages, the attachments' unfloored fallback, trimming from the tail, whole documents within the room less 512, `build_synthetic_search_exchange` and its `rag_auto_` ids), `core/rag/config.py` (`RAG_AUTOINJECT_MIN_SCORE`, `RAG_AUTOINJECT_TOP_K`, `RAG_WHOLE_DOC_MAX_TOKENS`), and the frontend's `resolveAutoInject` (`auto` on for models of 9B or less, or of unknown size). The forged call names `knowledge_search`, where Unsloth Studio names `search_knowledge_base`. The inline style and its block are LittleWhale's, after Unsloth Studio's inline recall.

## Limits

- The exchange and the inline block need a Chat Completions route; the gateway leaves other routes' requests as they are, so the exchange is missing there.
- An exchange finds its message by text: two user messages with the same text both match, and the exchange goes after the newer.
- Unsloth Studio's other fallbacks (a matched file's opening chunks, a covered attachment each, a knowledge base searched unfloored) and its project scopes are not ported: an environment has one folder.
- A model's size comes from its id only; a provider's listing is not read.
