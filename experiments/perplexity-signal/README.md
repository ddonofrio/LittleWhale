# Perplexity signal

An experiment: while an agent works, does the model's own uncertainty about each token show the moments where it goes wrong? [LWIE](https://github.com/ddonofrio/lwie), a local inference engine with an OpenAI-compatible API, returns that uncertainty on request. The experiment records a few runs of a workflow with it and looks whether anything is visible. LittleWhale's own code takes no part: a proxy between the two does the recording. How to change this folder's code is in [DEVELOPMENT.md](DEVELOPMENT.md). The question, the survey of published work, the contract of the fields, and the analysis procedure are recorded in LWIE's investigation journal, as entry [SIGNAL-01](https://github.com/ddonofrio/lwie/blob/claude/project-thread-u0hk8d/.agents/investigations/signal-01.md) on that repository's branch `claude/project-thread-u0hk8d`.

| Folder | Contents |
|---|---|
| `launcher/` | The one command that starts everything, has Mini Coder do the task, and keeps what it did, described [below](#launching). Go there to run the experiment. |
| [`tasks/`](tasks/README.md) | What the user asks in a run: Pong, small programs in seven languages, FizzBuzz with one clause changed, an interpreter, a queue for many threads. Go there to choose a task or to add one. |
| `recorder/` | The recording proxy and the replay of a recorded run, described [below](#recording). The launcher uses both; go there to record something else. |
| [`analysis/`](analysis/README.md) | What reads the recordings. Go there once a run is recorded. |
| [`outcomes/`](outcomes/README.md) | The scripts that decide what became of a run: one plays Pong in a headless browser, one builds and runs the programs of the other tasks. Go there once a run is recorded and before its analysis. |
| [`quantization/`](quantization/README.md) | The script that stores coarser weights of the model in the form LWIE loads. Go there to record the model with more quantization damage. |

On the Apple machine, follow [RUNBOOK.md](RUNBOOK.md): the commands in order, what each prints, and what to do when one fails.

## Launching

```sh
node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --batch ~/perplexity/batch-1
node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --task zib --runs 30 --batch ~/perplexity/zib-1     # another task
node experiments/perplexity-signal/launcher/launch.mjs --dry --runs 1 --batch /tmp/dry-1        # the same without a model
node experiments/perplexity-signal/launcher/launch.mjs replay --config experiments/perplexity-signal/launcher/mac.json --batch ~/perplexity/batch-1
```

It needs LittleWhale's Node (24.22.3 or later) and its setup (`npm run setup`). In order, the command:

1. checks that LWIE serves the model with the context asked for, or starts it with the command it is given; one that ran before is left running at the end;
2. starts the recording proxy, and sends one short request through it, the probe, with its replay: a check that does not hold, a seed that was not taken, or a thought in another place than `--thought` says ends the command before any run;
3. for each run, starts LittleWhale's web server on a home of its own, sets up the provider and Mini Coder over the HTTP API, gives it the task in a new folder, and waits for its answer or the time cap; then stops the server and closes the recording;
4. replays the runs, first the last request of each conversation of every run, then the others. `replay` does this step alone, and goes on where it was stopped.

A run that fails is written down and the next one starts. When LWIE cannot be had, the command ends, and the runs left are still to do: the same command does only the runs without a `run.json`. A batch has one task. To repeat a run, move its folder out of the batch first. Ctrl+C keeps the run in progress, marked `interrupted`, and stops what was started; a second Ctrl+C ends everything at once.

| Option | Default | Meaning |
|---|---|---|
| `--batch` | required | The folder of the batch |
| `--config` | none | A JSON file with any of these options by name; the command line wins. `lwie-repo` is told from the file's own folder. [`launcher/mac.json`](launcher/mac.json) is the one for the Apple machine |
| `--dry` | off | A model that plays Mini Coder's team with fixed answers takes LWIE's place. It writes its `pong.html` whatever the task |
| `--runs` | 3 | How many runs; run N has seed N |
| `--first-run` | 1 | The number of the first run, for a batch whose runs are to have seeds that no earlier batch used |
| `--task` | `pong` | The code of the [task](tasks/README.md): it decides what the user asks and the file that is expected |
| `--minutes` | 120 | The time cap of a run |
| `--context` | 32768 | The context LWIE has to serve. It is set on LWIE, when it loads the model (`-c 32768`); LittleWhale reads it from the model list, and the command refuses another one |
| `--max-tokens` | 16384 | The reply limit the proxy adds |
| `--thought` | `template` | `template`: LWIE leaves the thought in the text, ended by `</think>`, so Mini Coder runs on a copy of its harness whose agents have `reasoning.thoughtOpenedByTemplate` on. `apart`: LWIE gives it in `reasoning_content`, and the predefined harness is used, unless `--strict-tools` is given |
| `--model` | the first listed | The model's ID |
| `--lwie` | `http://127.0.0.1:8080` | LWIE's address, without `/v1` |
| `--lwie-start`, `--lwie-stop`, `--lwie-info` | none | Shell lines: what starts LWIE with its model, what stops it, and what tells its settings for the manifest. They run in `--lwie-repo`, whose commit goes to the manifest |
| `--lwie-wait`, `--lwie-silence` | 20, 90 | Minutes to wait for the model to be listed; seconds without a listed model after which a run is ended |
| `--strict-tools` | what the preset says, `adaptive` | LittleWhale's own option [Declare tools strict](../../engine/features/strict-tools/README.md): `adaptive`, `on` or `off`. Given, Mini Coder runs on a copy of its harness with that value, for every agent and the planner, and the manifest says it as `settings.strictTools`. Another option than `--strict`, with which the proxy declares the tools strict whatever this one says |
| `--without`, `--strict`, `--proxy-port` | none, off, any free one | The proxy's own |
| `--ignore-check` | none | A check the probe does not insist on; repeat it for more |
| `--littlewhale` | this repository | The LittleWhale to run |
| `--probe-only`, `--no-replay`, `--last-only` | off | End after the probe; leave the replay for later; replay only the last requests |

It ends with status 0 when every run was answered and every replay was sound, 1 when not, and 130 when it was interrupted.

| In the batch | Contents |
|---|---|
| `manifest.json` | The commits and versions of both programs, the computer, the model as LWIE lists it, what LWIE says of its settings, every option with the prompt as `settings.task`, the seeds, the task as `task` (its `code`, `file`, `language` and `check`), and each run's `run.json` |
| `launcher.log`, `lwie.log` | What the command said; what the command that starts LWIE said |
| `probe/` | The probe, a recording like a run's |
| `run-N/run.json` | `outcome` (`answered`, `failed` when the answer is an error, `time-cap`, `blocked` when it waits for a person, `paused`, `ended`, `lwie-gone`, `littlewhale-gone`, `interrupted`, or `error`), `detail` (the answer or the reason), `stopped_by_launcher`, times, counts, the failed checks, the files made, and the run's `task` (its code) and `expected_file` |
| `run-N/requests.jsonl` | The recorder's index, with `agent` added to each line: `lead`, `builder`, `checker`, `scout`, `planner`, or `other` |
| `run-N/environment/` | The folder the agents worked in |
| `run-N/littlewhale/` | LittleWhale's whole home of that run: its logs and traces in `logs/`, its sessions in `dsh/sessions/` |
| `run-N/littlewhale-server.log` | What LittleWhale's server said |

The rest of a run's folder is the recorder's. Paths inside LittleWhale's data name the place where the run took place, `home/`, which is moved into the run's folder when it ends.

## Recording

```sh
node experiments/perplexity-signal/recorder/proxy.mjs --upstream http://127.0.0.1:8080 --port 8090
```

LittleWhale's provider then takes `http://127.0.0.1:8090/v1` as its base URL. `--upstream` is LWIE's address without `/v1`: the path of each request is added to it. The proxy listens on this computer only, and prints `Recording proxy at <URL>` when it is ready. It stores no request header, so no key reaches the disk.

| Option | Meaning |
|---|---|
| `--max-tokens <n>` | The reply limit added when a request has none: 32,768 unless given. LWIE ends a larger one at what is left of its context, and would otherwise use its profile's own, much smaller limit. |
| `--without <name>` | Leaves one addition out; repeat it for more. The names are `logprobs` (and with it `top_logprobs`), `top_logprobs`, `seed`, `max_tokens`, `lwie_details`, `stream_options` (`include_usage: true`, added to a stream that does not ask for its usage, because LWIE counts a stream's tokens only then; the client is handed the stream without it), and `input_modalities`, which is `["text"]` in the model list for a model that declares no input kinds. |
| `--strict` | Declares every function of `tools` as `strict: true` before the request goes on. LWIE then holds each call that the model starts to the declared functions and their parameters, where without it the model may write any name. LittleWhale declares its tools strict itself, as long as the server takes them ([strict tools](../../engine/features/strict-tools/README.md)); before 1ffb2708 it left out those of its planner, which this option declares strict too. The request's `meta.json` says so under `added["tools.strict"]`, and `request.json` holds the tools as they went out. |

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
| `text_bytes` | The bytes of the `thinking` and `text` tokens are the text received. LWIE removes the marks of a thought and the line breaks after it, so the text is also compared without them. A call the reply broke off in may come back as text at its end, though its tokens are a call's, so that is allowed for too. `compared` says which form was equal. |
| `read_positions` | After a replay: the read tokens run from position 1 to the prompt's last, `usage.prompt_tokens` − 1. |
| `replay_prompt_tokens` | After a replay: the prompt was as long as when it was recorded. |

## Replay

The values of the tokens the model read come after the run, because asking for them makes LWIE read the whole prompt token by token:

```sh
node experiments/perplexity-signal/recorder/replay.mjs --folder /recordings/batch-1/run-1 --upstream http://127.0.0.1:8080
```

It sends each recorded request to LWIE again, one at a time, with `lwie_prompt_logprobs: true`, `logprobs: false`, and `max_tokens: 1`, and without `top_logprobs` and `max_completion_tokens`. `--last-only` takes only the requests that no later one extends. A request whose replay was answered is skipped, so the command can be stopped and started again; delete a `replay/` folder to repeat that one. It ends with status 1 when a replay was refused or one of its checks failed.
