# secret-redaction

## What it does

Credentials in what a tool returns reach the model as `[redacted]`: what the configured patterns match, and the run's own provider keys, wherever they appear in what a model is sent.

## How to use it

| Option | Kind | Effect | Presets |
|---|---|---|---|
| `redactSecrets` | toggle | Masks credentials | `littlewhale`, `unsloth` on; `deepseek`, `kilo` off |
| `redactPatterns` | list | Regular expressions (JavaScript, case-sensitive) of credential shapes masked in tool results | `littlewhale`: OpenAI-style `sk-` keys, GitHub tokens (`ghp_`, `gho_`, …, `github_pat_`), AWS access key ids (`AKIA…`), Hugging Face tokens (`hf_`); `unsloth`: Unsloth Studio's own keys and desktop tokens; others none |

```js
options: { "secret-redaction": { redactSecrets: true, redactPatterns: ["sk-[A-Za-z0-9_-]{20,}", "mycorp-[0-9a-f]{32}"] } }
```

The run's provider keys are masked whatever the list holds. A pattern that is not a regular expression masks nothing, and the user gets a note naming it when the node opens. When a provider key was masked, the user gets a notice: `secret-redaction: a provider key in the conversation was sent to the model as [redacted].`

Behaviors: `provider-key-masked`, `key-shape-masked`, `split-output-masked`, `off-verbatim`.

## How it works

- [`rule.mjs`](rule.mjs): the patterns, the masking, a masker for text that arrives in chunks (a credential open at the end of a chunk is held back until the next one), and the masking of a chat request's messages.
- [`plugin.mjs`](plugin.mjs), at the root: on `tools/post-execute` it masks the patterns' matches in each result's text. It joins the hook without `prepend`, so the features that wrap a result (tool-result-limits, which cuts it and saves it whole inside the environment) see the masked text; the session log holds it masked too.
- [`gateway.mjs`](gateway.mjs): the provider keys never enter the runtime, so they are masked by a gateway request transform on the host, in every message's text of an OpenAI Chat Completions request, and in the messages' text and tool results' output of an OpenAI Responses request's input, from the gateway's `context.keys`. The model never reads a key; the session log keeps the tool's result as it was, since the key was in the environment the agent read it from.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): the mask, its two patterns (the `unsloth` preset), and the hold-back of a credential cut between chunks, from `tool_loop_controller.py` and `tool_stream_exec.py`, generalized from Studio's two prefixes to the fixed heads of any pattern. DeepSeek Harness and Kilo Code mask nothing in tool results.

## Limits

- The engine streams no tool output to its client, so the chunk masker (`createStreamMasker`) is used by nothing yet; output a command writes in several pieces is masked whole once the result is complete.
- A provider key is masked in what the model is sent, not in the session log, and only in OpenAI Chat Completions and Responses requests; other wire formats pass untouched.
- A file a shell saved its long output to keeps the output unmasked; only the result's text is masked.
- A credential of a shape no pattern names, other than the provider keys, is not masked.
