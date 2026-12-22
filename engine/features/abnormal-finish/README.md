# abnormal-finish

## What it does

Handles a reply that ended without usable output: an empty reply is asked for again with its own counter, a reply that only thought is accepted, asked for again, or shown as the answer, and a reply the provider's content filter stopped ends the turn with an error that is never retried.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `emptyResponseRetries` | number, 0 to 20, or no limit | 2 | 5 | 2 | 0 |
| `reasoningOnlyAnswer` | select: `accept`, `retry`, `promote` | `promote` | `accept` | `retry` | `promote` |

```js
options: { "abnormal-finish": { emptyResponseRetries: 2, reasoningOnlyAnswer: "promote" } }
```

Texts, from [`rules.mjs`](rules.mjs): Kilo Code's `The provider repeatedly ended the response before returning usable output.` when empty replies outlast their retries, and `The response was blocked by the provider's content filter` for a filtered reply.

Behaviors: `empty-retried`, `empty-exhausted`, `unfinished-empty`, `promoted`, `not-promoted-when-cut`, `reasoning-only-retried`, `content-filtered`.

## How it works

[`plugin.mjs`](plugin.mjs) wraps `llm/stream` for an agent's requests, counts what the reply writes, and reads its finish with [`rules.mjs`](rules.mjs): a content-filter finish becomes a failure with code `CONTENT_FILTER`; a reply with no content, or one with no finish reason and nothing usable (Kilo Code's replayable condition), becomes `EMPTY_RESPONSE`; a clean stop with only a thought gets a text block with the thought (`promote`) or becomes `EMPTY_RESPONSE` (`retry`). A max-tokens finish is output-cut-recovery's. On `agent/request-error`, registered before the retry features, `CONTENT_FILTER` ends the turn and `EMPTY_RESPONSE` is asked for again at once while retries are left in the step. Each retry, give-up, promotion, and filtered reply is a `plugin:littlewhale/abnormal-finish` record.

## What it took from which project

Kilo Code (MIT, commit 7c44bcc): `INCOMPLETE_RESPONSE_RETRIES = 2`, its message, and the replayable condition (kilocode/session/processor.ts); the content-filter error (session/prompt.ts). DeepSeek Harness: `EMPTY_RESPONSE` among the retried codes. Unsloth Studio (AGPL-3.0, commit 2453070): a thought-only reply shown as the answer (`_finalize_reasoning_only_cumulative`).

## Limits

- An empty reply is asked for again without waiting; Kilo Code waits as for a failed request.
- With no retries, an empty reply ends the turn with the adapter's own error text.
