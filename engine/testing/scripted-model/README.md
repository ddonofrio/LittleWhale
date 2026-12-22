# Scripted model

## What it does

The scripted model is a local HTTP server that speaks OpenAI's Chat Completions protocol and OpenAI's Responses protocol, and whose every answer the test decides: a text, reasoning, a tool call, a malformed tool call, a tool call written as text, an HTTP error, a stall, a dropped connection. End-to-end tests point a real runtime at it as they would at a real provider: DeepSeek Harness reaches it through its `llm-pi-ai` adapter, on a route with `api: "openai-completions"` (or `openai-responses`, the route a provider of the `openai` kind takes) and the server's `baseURL`. It also answers OpenAI's embeddings, image, speech, and transcription endpoints and OpenRouter's video jobs, and it records every request it receives so a test can check what the runtime sent.

## How to use it

```js
import { startScriptedModel, say, call, callRaw, overflow, lastUserText, toolResults } from "../testing/scripted-model/index.mjs";

const model = await startScriptedModel({
  models: {
    lead: { contextWindow: 32000, maxOutput: 4096, script: [call("write", { path: "a.txt", content: "hi" }), say("Done.")] },
    helper: { script: [say("ok")] },
  },
  routes: [{ match: (request) => lastUserText(request).includes("Summarize"), respond: say("summary") }],
});
// Point the runtime at model.baseURL ("http://127.0.0.1:<port>/v1") with model id "lead", run it, then:
assert.deepEqual(toolResults(model.requestsFor("lead")[1]).map((result) => result.id), ["call_1_0"]);
model.assertDone();
await model.close();
```

### `startScriptedModel(options)`

| Option | Default | Meaning |
|---|---|---|
| `models` | required | One entry per model id: `contextWindow`, `maxOutput`, `input` (what it takes, such as `["text", "image"]`), and `script`, the queue of steps. Each chat request, on `POST /v1/chat/completions` or `POST /v1/responses`, consumes the next step of its model's queue. |
| `routes` | `[]` | `{match(request), respond}` pairs, checked first and in order. A matching route answers with its step and consumes no queue. |
| `onExhausted` | `"error"` | What a request gets when its model's queue is empty. `"error"`: HTTP 500 with a message naming the model, and the request counts as unscripted. `"repeat-last"`: the queue's last step again. |
| `apiKey` | none | When set, every request without `Authorization: Bearer <apiKey>` gets OpenAI's 401 `invalid_api_key`, and consumes nothing. |
| `endpoints` | defaults | `{embeddings, images, speech, transcriptions, videos}`: functions `(request) => response` that replace the default answer of each extra endpoint (`videos` answers every request of the video jobs API; its `method` and `path` say which). A response is an object (sent as JSON), a Buffer or string (sent as it is; speech as `audio/wav`, a video's content as `video/mp4`), or a `fail(…)` step. |

It returns:

- `baseURL`: `http://127.0.0.1:<port>/v1`. The port is chosen by the system.
- `requests`: every request, in arrival order, as `{at, method, path, model, authorization, body, step, aborted}`. `body` is the parsed JSON, or the text of a body that is not JSON (a transcription's form). `step` is the step that answered, after a function step was called; null when none did. `aborted` is true when the client went away before the answer ended.
- `requestsFor(id)`: the chat requests of one model id, Chat Completions and Responses alike.
- `pending(id)`: the steps a model's queue still holds.
- `assertDone()`: throws, naming each model with steps left and each unscripted request, with the reason it was not scripted.
- `close()`: stops the server and ends the streams that still hang.

### Steps

A step is what the model answers to one request. The answering steps share these options: `reasoning` (sent as `reasoning_content` deltas before the text), `finish` (`"stop"` by default, `"length"`, `"content_filter"`, or any other string), `usage` (`{prompt_tokens, completion_tokens}`; by default the prompt tokens are the request's messages serialized and the completion tokens the answer's text, both at four characters a token; other fields, such as `prompt_tokens_details` or a provider's `cost`, are sent as given; `false` sends no usage), `chunkSize` (characters per delta; the whole text in one delta when not set), `delayMs` (milliseconds between two chunks), and `until` (a function called with the request when the step is chosen; the answer starts once the promise it returns resolves, so a test holds an answer until the event it means, such as `until: () => h.next("agent", …)`, instead of guessing a delay).

| Step | Streamed (`stream: true`) | Not streamed |
|---|---|---|
| `say(text, options)` | `reasoning_content` deltas, then `content` deltas, then a chunk with `delta: {}`, `finish_reason: "stop"`, and `usage`, then `data: [DONE]`. The first delta carries `role: "assistant"`. | One `chat.completion` with `message: {role, content, reasoning_content?}`. |
| `call(name, args, {id, text})` | `content` deltas for `text`, if any, then `delta.tool_calls: [{index: 0, id, type: "function", function: {name, arguments}}]`, with later argument pieces as `{index, function: {arguments}}`; finish reason `tool_calls`. The id is `call_<request number>_<index>` when not given. | `message.tool_calls`, and `content: null` when there is no text. |
| `calls([{name, args, id}], options)` | As `call`, one tool call per index. | As `call`. |
| `callRaw(name, argumentsText, options)` | As `call`, with `arguments` sent exactly as given. | As `call`. |
| `raw(payloads, {delayMs})` | Each payload as a `data:` line: an object as JSON, a string as it is. Nothing is added, not even `[DONE]`. | The first payload is the whole body. |
| `fail(status, {code, message, type, retryAfter})` | HTTP `status` with `{error: {message, type, param: null, code}}`, and `Retry-After` when `retryAfter` is given. | The same. |
| `overflow()` | 400, `code: "context_length_exceeded"`, `type: "invalid_request_error"`, and OpenAI's sentence: "This model's maximum context length is *window* tokens. However, your messages resulted in *n* tokens. Please reduce the length of the messages." The window is the model's `contextWindow`. | The same. |
| `rateLimit(seconds)` | 429, `code: "rate_limit_exceeded"`, `type: "requests"`, `Retry-After: seconds` (default 1). | The same. |
| `serverError()` | 500, `type: "server_error"`. | The same. |
| `hang({afterChunks, from})` | The SSE headers, the first `afterChunks` chunks of `from` (default none), then nothing until the client goes away. The finishing chunk is never sent. | Nothing until the client goes away. |
| `disconnect({afterChunks, from})` | The first `afterChunks` chunks of `from` (default none), then the server drops the connection. | The connection is dropped at once. |
| `empty()` | Only `data: [DONE]`: no chunk, no finish reason. | A `chat.completion` with `choices: []`. |
| `(request) => step` | Whatever step the function returns for the recorded request. | The same. |

`from` defaults to `say("Working on it.", { chunkSize: 4 })`. A tool call written as text is a `say` whose text holds the call.

### On the Responses API

A request to `POST /v1/responses` is answered by the same steps, in the Responses format:

| Step | Streamed (`stream: true`) | Not streamed |
|---|---|---|
| An answering step | Named events (`event:` and `data:` lines), each with its `type` and `sequence_number`: `response.created`; then one output item per part, each `response.output_item.added`, its deltas, and `response.output_item.done`: the reasoning as a `reasoning` item's summary (`response.reasoning_summary_text.delta`), the text as a `message` item's `output_text` (`response.output_text.delta`), each tool call as a `function_call` item with `call_id` and `id` `fc_<request number>_<index>` (`response.function_call_arguments.delta`, then `.done`); last `response.completed`, or `response.incomplete` with `incomplete_details.reason` when the finish is not `stop` or `tool_calls` (`length` is `max_output_tokens`), holding the output and the usage. No `[DONE]`. | One `response` object with `status`, `output`, and `usage`. |
| `hang`, `disconnect` | The first `afterChunks` events of `from`, never the last. | As on Chat Completions. |
| `empty` | Nothing: the stream ends with no event. | A `response` with `output: []`. |
| `raw`, `fail`, and the errors | As on Chat Completions. | The same. |

The usage is `usageOf`'s under the Responses names: `prompt_tokens` is `input_tokens`, `completion_tokens` is `output_tokens`, and `prompt_tokens_details.cached_tokens` and `completion_tokens_details.reasoning_tokens` go to `input_tokens_details` and `output_tokens_details`. A step gives its usage under the Chat Completions names on either API.

### Other endpoints

| Path | Default answer |
|---|---|
| `GET /v1/models` | The scripted model ids, each with `context_length`, `max_output`, and `input_modalities` when the script gives them. |
| `POST /v1/embeddings` | One unit vector per input text, derived from the text (the same text always gives the same vector), at the request's `dimensions` or 16. |
| `POST /v1/images/generations` | `n` (default 1) transparent PNGs of one pixel, as `b64_json`. |
| `POST /v1/audio/speech` | A tenth of a second of silence as a WAV file, `audio/wav`. |
| `POST /v1/audio/transcriptions` | `{"text": "This is a scripted transcript."}` |
| `POST /v1/videos` | A job, `{id: "video_<request number>", status: "pending", polling_url}` |
| `GET /v1/videos/<id>` | The job completed: `{id, status: "completed", polling_url, unsigned_urls: ["…/videos/<id>/content?index=0"], usage: {cost: 0}}` |
| `GET /v1/videos/<id>/content` | Sixteen bytes of an MP4 (an `ftyp` box), `video/mp4` |
| Anything else | 404 with an error envelope, `code: "unknown_url"`. |

### Readers

`lastUserText(request)`, `toolResults(request)` (`[{id, text}]` of the `tool` messages, or of the `function_call_output` items), `toolNames(request)` (the tools the request offers), and `systemText(request)` (the system and developer messages) read a recorded chat request: a Chat Completions request's `messages`, or a Responses request's `input`. They live in [readers.mjs](readers.mjs).

### What DeepSeek Harness does with each step

[e2e/dsh-wire.e2e.mjs](e2e/dsh-wire.e2e.mjs) runs `dsh --profile sdk` through its SDK client against the scripted model and shows:

| Step | What the runtime does |
|---|---|
| `say(text)` | The turn completes; `finalResponse` is the text. The request is streamed and carries `Authorization: Bearer <key>` from the route's `apiKeyEnv`. |
| `say(text, {reasoning})` | The assistant message holds a `reasoning` block, then the `text` block. |
| `call("todo_write", …)` then `say(…)` | The tool runs; the next request holds a `tool` message with the call's id and the tool's output ("Updated todo list: 0 pending, 1 in progress, 0 completed."). |
| `callRaw("todo_write", '{"todos": [')` | No tool runs and nothing is retried. The turn ends with `reason: {kind: "error", error: {code: "MALFORMED_RESPONSE", message}}`, where the message is `Tool call "todo_write": Unexpected end of JSON input`, a blank line, `Received arguments:`, and the arguments as sent. `RunResult.finishReason` is `"error"` and `finalResponse` is empty. |
| `overflow()` | The runtime retries HTTP 400 twice, one second apart (two `llm/retry` events, three requests), then ends the turn with `error: {code: "CONTEXT_WINDOW_EXCEEDED", status: 400, message: "400: " + the error object as JSON}`. In a first turn, with nothing to compact, no compaction is attempted. |

## How it works

- [steps.mjs](steps.mjs) builds steps: plain objects with a `kind` (`answer`, `raw`, `fail`, `hang`, `disconnect`, `empty`). `say`, `call`, `calls`, and `callRaw` all build an `answer`.
- [script.mjs](script.mjs) holds the queues and decides which step answers a chat request: the first matching route, else the next step of the request's model, else the exhaustion rule. It calls function steps with the recorded request.
- [wire.mjs](wire.mjs) renders a step as OpenAI sends it: stream chunks or a completion (Chat Completions), events or a response (Responses), or an error envelope, and estimates usage.
- [endpoints.mjs](endpoints.mjs) gives the default answers of the endpoints other than chat completions.
- [server.mjs](server.mjs) is the HTTP glue: it reads and records each request, checks the API key, asks the script for a step, and writes what wire.mjs renders. A queue's step is taken when the request's body has been read, so requests are answered in that order even when several streams are open at once. Writes stop when the connection closes; a request whose connection closed before its answer ended, and that the server did not drop itself, is marked `aborted`.
- [types.mjs](types.mjs) holds the shared JSDoc types.

The module has no state outside the object `startScriptedModel` returns, and needs no package beyond Node's built-in modules.

## What it took from which project

Nothing was ported. The wire format follows OpenAI's Chat Completions API as DeepSeek Harness's pi-ai adapter (`@earendil-works/pi-ai`, `dist/api/openai-completions.js` under `vendor/deepseek/node_modules`) reads it: it accepts `reasoning_content`, tool call deltas keyed by `index`, and usage on the finishing chunk.

The Responses format follows OpenAI's Responses API as the same adapter reads it (`dist/api/openai-responses-shared.js`, `processResponsesStream`): output items keyed by `output_index`, a tool call's id made of its `call_id` and item `id`, and the usage in the last event's response; and the event and object shapes of the `openai` package's `resources/responses` types.

## Limits

- The e2e test ([`e2e/dsh-wire.e2e.mjs`](e2e/dsh-wire.e2e.mjs)) imports DeepSeek Harness's SDK client by its path under `vendor/deepseek`, not through [`runtime/dsh.mjs`](../../runtime/dsh.mjs).
- The server does not check that a request is a valid Chat Completions or Responses request beyond its body being JSON; it answers whatever its script says.
- On Responses, reasoning is sent as a summary with no `encrypted_content`, and refusals, annotations, and hosted tools are never sent.
- Usage is an estimate at four characters a token, not a tokenizer's count.
- `hang` and `disconnect` send chunks of an answer step only; for other partial streams, use `raw` without `[DONE]` and the stream ends normally, or a function step.
- The transcription endpoint does not parse its multipart form; the recorded body is the form's text.
- Requests are recorded once their body is read; a client that goes away while sending its body is not recorded.
