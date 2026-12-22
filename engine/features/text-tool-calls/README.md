# text-tool-calls

## What it does

A small model often writes its tool calls as text (`<tool_call>{…}</tool_call>`, `<function=…>`, `[TOOL_CALLS]`, bare JSON, …) instead of the server's structured calls. This feature reads those calls out of the answer and turns them into real tool calls before DeepSeek Harness sees the answer, so they run through the normal pipeline (permissions, environment, caps, repair) and the session log holds native calls.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `textToolCalls` | toggle | on / off / off / on |
| `maxTextCallsPerStep` (advanced; inert unless `textToolCalls`) | number 1–64, or no limit | 8 in every preset |

```js
options: { "text-tool-calls": { textToolCalls: true, maxTextCallsPerStep: 8 } }
```

- Dialects read: Hermes/Qwen JSON (`<tool_call>`), Qwen3-Coder XML (`<function=…><parameter=…>`), GLM (`<arg_key>`/`<arg_value>`), Gemma 4 (`<|tool_call>call:NAME{…}`), Llama `<|python_tag|>` (JSON or `NAME.call(…)`), Mistral `[TOOL_CALLS]` (array or `NAME[ARGS]{…}`), DeepSeek R1/V3 (`<｜tool▁calls▁begin｜>`), Kimi K2, MiniMax (`<minimax:tool_call>`), LFM (`<|tool_call_start|>[f(x=1)]`), and the markerless forms: bare JSON `{"name", "arguments"}`, Gemma's `call:NAME{…}` at a line start, and `NAME[ARGS]{…}`.
- Only a name the request offers is promoted, written exactly. A markerless form never calls an execution-class or MCP tool (`bash`, `write`, `edit`, `mcp__…`), since a model quoting a command in prose would run it.
- Nothing in a thought (`<think>…</think>`, including one the template opened), inline code, or (for markerless forms) a fenced block is promoted.
- The answer streams as it comes; the gateway holds back only what may be a call, from its first marker. A call's markup leaves the answer; an unknown tool's markup is let out as text at the end.
- Arguments found as text are typed by the tool's schema (`"5"` → `5` for an integer).
- Past `maxTextCallsPerStep` calls from text in one step, the rest do not run: each gets an error result naming every skipped call (Unsloth Studio's note).
- When the model's server refuses the answer because it cannot parse it as tool calls (llama-server's `Failed to parse input at pos …` and its kin), the step is asked again once with `tool_choice: "none"` and this feature reads the calls from the text. The client gets a notice.
- Requests that offer no tools, set `tool_choice: "none"` themselves, or ask for a JSON response format are left alone. Text in an answer that already has a native call is not read for more calls.
- A model that closes a call twice leaves the second close as text (`</function>\n</tool_call>`). In an answer that carries a call, native or read from text, a text that is **nothing but** closing tags of the dialects above and whitespace is dropped: the client does not see it, the log does not hold it, and the model does not read it again. The client gets the notice `The model called a tool and left closing markup of a call as its answer's text, which was dropped: …`. One word beside the tags, or no call in the answer, and the whole text stays.
- The client gets the notice `The model wrote a tool call as text, which was turned into a call of …`, quoting the text.

## How it works

`parse.mjs` finds every call in a text and its span, overlap-free and in order; `loose.mjs` reads Gemma's and Python's argument spellings. `stream.mjs` is the holder: it lets prose out as it comes and holds from the first marker outside a thought or inline code (and a partial marker at a piece's end). `transforms.mjs` is the gateway transform: at the end of the stream (or on a non-streamed body) it emits the held prose without the calls' markup, one `tool_calls` chunk with ids `call_text_<16 hex>` and typed arguments, and finish reason `tool_calls`. `leftover.mjs` knows the closing tags and holds the start of a streamed text while all of it may be such tags, which a model's ordinary first words end at once; the transform drops it at the end of an answer with a call, or lets it out. `plugin.mjs` runs in the runtime: on the logged assistant message it picks the text calls past the limit and denies them at `tools/pre-execute` with the note; on `agent/request-error` it recognizes a parse rejection, retries the step once, and labels the retried request (`littlewhale.request`) so the gateway sends `tool_choice: "none"` and reads the text.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): the dialects and their quirks from `studio/backend/core/inference/tool_call_parser.py` (Hermes, function XML, GLM, Gemma, python_tag, Mistral, DeepSeek, Kimi, MiniMax, LFM, bare JSON, `[ARGS]` rehearsal), the stream signals and holding from `tool_loop_controller.py` (`TOOL_XML_SIGNALS`), the per-turn cap of 8 and its note (`_MAX_TOOL_CALLS_PER_TURN`, `tool_call_limit_nudge`), the execution-class rule for markerless forms, and the parse-rejection retry (`stream_errors.py`, `llama_cpp.py`). Relaxed JSON comes from tool-call-repair's port of `relaxed_json.py`. LittleWhale's earlier `textToolCalls` rule (web/runtime/cordis/harness-rules.mjs) promoted Hermes JSON only. DeepSeek Harness and Kilo Code read native calls only, hence off in their presets.

## Limits

- A name is promoted only when written exactly; a near miss is left as text (tool-call-repair renames native calls only).
- Calls from text run after the whole answer has arrived; a native call streams its arguments as they come.
- The over-limit calls are logged as calls with an error result, not dropped from the log, since DeepSeek Harness logs the answer before any hook can edit it.
- The parse-rejection retry happens once per step; a second rejection ends the turn as DeepSeek Harness reports it.
- Calls in the Responses or Anthropic Messages APIs are not read: only Chat Completions answers are.
