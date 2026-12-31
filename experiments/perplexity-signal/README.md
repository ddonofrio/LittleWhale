# Perplexity signal

An experiment: while an agent works, does the model's own uncertainty about each token show the moments where it goes wrong? [LWIE](https://github.com/ddonofrio/lwie), a local inference engine with an OpenAI-compatible API, returns that uncertainty on request. The experiment records a few runs of a workflow with it and looks whether anything is visible. LittleWhale's own code takes no part: a proxy between the two does the recording. How to change this folder's code is in [DEVELOPMENT.md](DEVELOPMENT.md). The question, the survey of published work, the contract of the fields, and the analysis procedure are recorded in LWIE's investigation journal, as entry [SIGNAL-01](https://github.com/ddonofrio/lwie/blob/claude/project-thread-u0hk8d/.agents/investigations/signal-01.md) on that repository's branch `claude/project-thread-u0hk8d`.

| Folder | Contents |
|---|---|
| `recorder/` | The recording proxy and the replay of a recorded run, described below. Go there to record. |
| [`analysis/`](analysis/README.md) | What reads the recordings. Go there once a run is recorded. |

## Recording

```sh
node experiments/perplexity-signal/recorder/proxy.mjs --upstream http://127.0.0.1:8080 --port 8090
```

LittleWhale's provider then takes `http://127.0.0.1:8090/v1` as its base URL. `--upstream` is LWIE's address without `/v1`: the path of each request is added to it. The proxy listens on this computer only, and prints `Recording proxy at <URL>` when it is ready. It stores no request header, so no key reaches the disk.

| Option | Meaning |
|---|---|
| `--max-tokens <n>` | The reply limit added when a request has none: 32,768 unless given. LWIE ends a larger one at what is left of its context, and would otherwise use its profile's own, much smaller limit. |
| `--without <name>` | Leaves one addition out; repeat it for more. The names are `logprobs` (and with it `top_logprobs`), `top_logprobs`, `seed`, `max_tokens`, `lwie_details`, `stream_options` (`include_usage: true`, added to a stream that does not ask for its usage, because LWIE counts a stream's tokens only then; the client is handed the stream without it), and `input_modalities`, which is `["text"]` in the model list for a model that declares no input kinds. |

A server that does not know `logprobs` may answer 400 to it: then use `--without logprobs`.

### Runs

A chat request is recorded in the run that is open, and refused with 503 when none is. A launcher opens, switches, and closes runs over HTTP, on the proxy's own address:

```sh
curl -X PUT http://127.0.0.1:8090/__recorder/run -d '{"folder":"/recordings/batch-1/run-1","run":1,"seed":1}'
curl http://127.0.0.1:8090/__recorder/run             # the open run: requests, in_flight, failed_checks, last_request_at
curl -X DELETE http://127.0.0.1:8090/__recorder/run
```

`PUT` makes the folder, closes the run before it, and starts numbers and seeds again: the seed of request `n` is the run's seed × 100,000 + `n`. It answers 409, and changes nothing, while an exchange of the open run is in progress (ask again) or when the folder already holds a recording; and 400 when `folder` is not an absolute path, or `run` or `seed` is not an integer of 0 or more. `DELETE` answers 409 during an exchange too. Stopping the proxy with SIGINT or SIGTERM closes the run, with the exchanges in progress marked aborted.

### What a run folder holds

| File | Contents |
|---|---|
| `recorder.json` | The run's number and seed, LWIE's address, the proxy's options, when the run opened and closed, and in `passed` the requests that were not chat, counted since the proxy started, with the models whose input kinds were added. |
| `requests.jsonl` | One line per chat request, in order of arrival: `n`, `at`, `path`, `status` (null without an answer), `aborted`, `system_sha256` and `tools`, which tell which agent spoke, `messages`, `extends`, `seed`, `prompt_tokens`, `completion_tokens`, `finish_reason`. |
| `requests/0001/request.json` | The body, exactly as sent to LWIE. |
| `requests/0001/response.sse` | The bytes, exactly as received; `response.json` for a reply that is not a stream. Absent when no answer came. |
| `requests/0001/meta.json` | Times, `status`, `aborted`, `error`, the fields `added` and what they `replaced`, `finish_reason`, `usage`, `sampling`, and `checks`. `ended_at` is null while the exchange is in progress. |
| `requests/0001/generated.jsonl` | One line per generated token. Absent when the reply carried no records. |
| `requests/0001/prompt.jsonl` | One line per read token, from the replay. |
| `requests/0001/replay/` | The replay's own request, response, and `meta.json`. |

`extends` is the latest earlier request whose messages are the longest beginning of this one's. It is null for the first request of a conversation, and also after LittleWhale rewrote the conversation, as compaction does.

The client is handed the reply without the chunk that carries the records and without any `lwie_` key. One trace of the experiment stays: with `lwie_details`, LWIE sends a chunk for every token, so a token with no visible text gives the client an empty delta, like those LWIE sends to keep a connection alive.

### Checks

Each check in `meta.json` is `{ok, …}` with what it compared. `ok` is null, with `why`, when there was nothing to compare, as for an aborted reply. A failed check is recorded and stops nothing.

| Check | What must hold |
|---|---|
| `token_count` | There are as many token records as `usage.completion_tokens`. |
| `token_ids` | The records' IDs are those of `lwie_details`. |
| `text_bytes` | The bytes of the `thinking` and `text` tokens are the text received. LWIE removes the marks of a thought and the line breaks after it, so the text is also compared without them, and `compared` says which form was equal. |
| `read_positions` | After a replay: the read tokens run from position 1 to the prompt's last, `usage.prompt_tokens` − 1. |
| `replay_prompt_tokens` | After a replay: the prompt was as long as when it was recorded. |

## Replay

The values of the tokens the model read come after the run, because asking for them makes LWIE read the whole prompt token by token:

```sh
node experiments/perplexity-signal/recorder/replay.mjs --folder /recordings/batch-1/run-1 --upstream http://127.0.0.1:8080
```

It sends each recorded request to LWIE again, one at a time, with `lwie_prompt_logprobs: true`, `logprobs: false`, and `max_tokens: 1`, and without `top_logprobs` and `max_completion_tokens`. `--last-only` takes only the requests that no later one extends. A request whose replay was answered is skipped, so the command can be stopped and started again; delete a `replay/` folder to repeat that one. It ends with status 1 when a replay was refused or one of its checks failed.
