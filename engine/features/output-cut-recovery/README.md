# output-cut-recovery

## What it does

Picks up a reply cut by its token limit. A thought cut before any answer is retried with thinking off, from where it had got to; a cut answer is continued, by prefill or by a message asking to continue; what is left cut is reported, and a turn that ends on the limit ends `max-tokens`, never `completed`.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `lengthContinuations` | number, 0 to 10, or no limit: continuations per step | 2 | 0 | 0 | 2 |
| `answerContinuation` | select: `prefill`, `message`, `off` | `message` | `off` | `off` | `prefill` |

```js
options: { "output-cut-recovery": { lengthContinuations: 2, answerContinuation: "prefill" } }
```

`prefill` sends the partial answer as the last assistant message to continue (`continue_final_message`), for servers that take it; `message` sends it followed by the user message `Continue exactly where you stopped.`; `off` leaves a cut answer as it is. A cut thought is retried under every value while `lengthContinuations` is not 0. With no limit, an answer is continued while its continuation fits in the window, and a thought is retried until the model acts.

Texts, from [`rules.mjs`](rules.mjs): the thought's progress (`Where I had got to:` and the last 600 characters) and the act-now message, Unsloth Studio's; the warnings `The model hit its output limit, so this response may be incomplete.` and its reasoning variant, Kilo Code's; after the retries of a thought, Unsloth Studio's thinking-exhausted message (the window was full) or cap-spent message (the reply's cap was spent), as a notice and as the turn's answer.

Behaviors: `thought-retried`, `answer-prefilled`, `answer-asked`, `echo-not-continued`, `continuations-capped`, `thinking-exhausted`, `cap-spent`, `off-warns`, `steps-not-counted`, `must-fit`, `live-continued`.

## How it works

[`plugin.mjs`](plugin.mjs) wraps `llm/stream` for an agent's requests. When an attempt finishes on `max-tokens`, [`rules.mjs`](rules.mjs) decides: a reply with tool calls is left to tool-call repair; an answer that is an echo loop (Unsloth Studio's repetition guard, ported) is not continued; otherwise the plugin sends the continuation through `ctx.llm.stream` with the step's request and the added messages, only when its prompt fits in the window (token-budget's room, else an estimate). [`stream.mjs`](stream.mjs) joins the attempts into the step's one reply: each attempt's blocks under new indexes, the last attempt's usage and finish. A thought's retry, and every continuation after it, carries the request field that [`transforms.mjs`](transforms.mjs) turns into thinking off (`enable_thinking: false`, no thinking budget or effort; `reasoning: { enabled: false }` on OpenRouter routes); a prefilled answer uses the gateway's `prefill` field, priced by token-budget's `addition`. Each continuation and each reply left cut is a `plugin:littlewhale/output-cut-recovery` record; a thought exhausted after its retries writes a `turnEnd` record when the turn stops.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): the length continuations (`_MAX_LENGTH_CONTINUATIONS = 2`, llama_cpp.py), the texts of tool_call_parser.py, and repetition_guard.py. Kilo Code (MIT, commit 7c44bcc): the output-limit warnings (kilocode/session/processor.ts). DeepSeek Harness reports the turn as `max-tokens` and continues nothing.

## Limits

- Continuations stay inside the step: the session logs one assistant message with each attempt's blocks, and step counters count the step once.
- A cut thought's own recovery after the step is compaction-triggers' (`recoverCutThought`); this feature works within the step.
- Under `message`, a model may restart rather than continue, and the joined text may repeat or run words together.
