# Runbook for the Apple machine

The commands of the experiment in order, for one sitting at the Mac that has LWIE and the model. What the options mean and what a batch holds is in [README.md](README.md#launching).

Statements marked **(unverified)** could not be tried where this was written: a Linux container without the model, where the launcher ran with LittleWhale's scripted model and with LWIE's daemon on its test module. The durations come from LWIE's plan for token scores, itself an estimate: 25 to 27 tokens written per second, and 35 to 40 ms per token read in a replay.

Two terminals help: one for the commands, one to look at files. Every command starts in LittleWhale's folder, with LWIE's checkout beside it as `../lwie`; if it is elsewhere, add `--lwie-repo <path>`.

## 1. Prerequisites

About 15 minutes, most of it building **(unverified)**.

```sh
node --version                                      # v24.22.3 or later, or v26.13.1 or later
ls "/Applications/Google Chrome.app" > /dev/null && echo Chrome is there
df -h ~                                             # 20 GB free is ample
git switch claude/project-thread-u0hk8d && git pull && git status --short     # prints no changed file
npm run setup                                       # ends with "8 passed, 0 failed, 0 skipped" and npm notices
(cd ../lwie && git log -1 --format=%h%x20%s && git status --short && ./scripts/build)
curl -s http://127.0.0.1:8080/v1/models || echo LWIE is not running
```

- **LWIE's own checks come first.** Its token scores have a runbook of their own, `.agents/investigations/signal-01/device-runbook.md` in LWIE's repository; begin here once that one has passed through the request over HTTP.
- **LWIE's version** has to be one whose Qwen3.5 module returns token scores. The daemon alone is not enough: with another module every request is refused with a message that names `token-scores`. The probe of step 3 finds this.
- **Nothing else works on the Mac:** no build, no measurement, no other inference. `pgrep -fl 'lwied|splash|llama|steady|cargo'` prints nothing. One job at a time is the rule of this Mac, and the runs load the GPU for hours.
- **LWIE must not be running**, so that the launcher starts it with the right context. If it answers, `(cd ../lwie && ./lwie stop)`.
- **A build of LWIE has to be made again after its source changed.** `./lwie` builds only what is missing.
- **Chrome** is what Mini Checker opens the game in. Without it the run goes on, but the game is not tried.
- Quit other programs that use much memory. Keep the Mac on power: the commands below start with `caffeinate -i`, which keeps it awake **(unverified)**; leave the lid of a laptop open.

## 2. A dry run, without the model

Under a minute.

```sh
node experiments/perplexity-signal/launcher/launch.mjs --dry --runs 1 --batch ~/perplexity/dry-1
```

Goes well when it prints, among other lines, and ends with `done: …/dry-1`:

```
probe ok: … thought in the text, ended by </think>; …
run 1: answered after 0.1 min: 11 requests, … 0 failed checks, files: pong.html; Pong is in pong.html. …
```

**Check** in the long line of `run 1` what the tools of this Mac said, which the container could not show:

- `bash said:` is followed by the size of `pong.html`, 134 **(unverified)**. `no sandbox backend is usable` means that no agent can run a command: see [When a step fails](#when-a-step-fails).
- `the browser said:` is followed by `Opened pong.html from the workspace`. An error there means that Chrome was not found.
- `The picture: Error: browser_screenshot needs a model that takes images` is right: OmniCoder is served as a model that reads text only.

## 3. A rehearsal with the model

One short request through the proxy, and its replay. One to three minutes, most of it loading the model **(unverified)**.

```sh
caffeinate -i node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --probe-only --batch ~/perplexity/rehearsal-1
```

Goes well when it prints:

```
starting LWIE: ./lwie -m omnicoder -c 32768
LWIE serves omnicoder-9b with a context of 32768 tokens at http://127.0.0.1:8080
recording proxy at http://127.0.0.1:…
probe ok: … tokens written in … s, … read again in … s; thought in the text, ended by </think>; sampling {…}
stopping LWIE: ./lwie stop
```

**Check** before going on:

- `sampling` has `"temperature":0.6`, `"top_k":20`, `"top_p":0.95`, `"enable_thinking":true`, and `"rule":false`.
- `thought` is `in the text`. `not seen` means that the thought was longer than the probe's 1,024 tokens: give the command again with `--batch ~/perplexity/rehearsal-2`, or read `probe/requests/0001/response.sse`.
- The two rates: tokens written per second, and seconds per token read again. They say how long steps 5 and 6 take. Loading and reading the prompt are in the first one.
- The values look like values: `head -5 ~/perplexity/rehearsal-1/probe/requests/0001/generated.jsonl | cut -c1-300` shows log-probabilities of 0 or less and ranks from 1.

## 4. A short run with the model

Optional, and worth its time the first time: it is the only step before the real runs in which OmniCoder reads Mini Coder's prompts. Five to fifteen minutes **(unverified)**.

```sh
caffeinate -i node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --runs 1 --minutes 15 --no-replay --batch ~/perplexity/short-1 --task hello-python
```

Goes well when it ends with `run 1: answered after …`, `0 failed checks`, and `files: hello.py`. **Check** `refused_requests` in `~/perplexity/short-1/run-1/run.json`: it is empty. A refused request says why in its `response.json`.

## 5. The three runs

The command below records Pong. For another task add `--task <code>`, with a code of [tasks/README.md](tasks/README.md); each task needs a batch of its own. In `mac.json`, or any file given with `--config`, it is `"task": "<code>"`.

One command. It records the three runs and then replays the last request of each conversation, which holds nearly everything the agents read; the replay is step 6 and can be cut off.

```sh
caffeinate -i node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --last-only --batch ~/perplexity/batch-1
```

It takes up to two hours a run, the cap, so up to six hours before the replay; how much less is not known **(unverified)**. It prints a line each minute:

```
run 1: starting LittleWhale
run 1: Mini Coder is at work; watch it at http://127.0.0.1:…, without touching it
run 1: 12.0 min, 14 requests, 0 with a failed check
run 1: answered after 41.3 min: 38 requests, … tokens written, 0 failed checks, files: pong.html
```

**While it runs:** the number of requests grows. A single reply can take over ten minutes: 16,384 tokens at 25 a second are eleven. After 90 seconds without an answer from LWIE's model list the run is ended by itself.

A run that ends with `time-cap` or `failed` is a recording too, and is kept: what matters is that `requests` is not 0 and that few checks failed. To repeat a run, move its folder away, `mv ~/perplexity/batch-1/run-2 ~/perplexity/batch-1-run-2-old`, and give the same command: it does only what is missing. A run cut off by Ctrl+C counts as done until it is moved.

Disk: about 3.4 KB for each token written, so 100,000 tokens are 340 MB.

## 6. The replay

Step 5 goes on with it by itself. To do it later or go on with it, alone:

```sh
caffeinate -i node experiments/perplexity-signal/launcher/launch.mjs replay --config experiments/perplexity-signal/launcher/mac.json --last-only --batch ~/perplexity/batch-1
```

It prints `replay of run-1: request 7: ok` for each request, and at the end `done: …`. It first sends the last request of each conversation of the three runs, then all the others. Its time is the sum of the `prompt_tokens` in the three `run.json` files × 0.04 s for everything: 40 requests of 8,000 tokens are 3.5 hours a run **(unverified)**. The last requests alone take a small part of that.

`--last-only` is the choice for the first sitting, because machine time is scarce. It is enough for the values of what was read wherever a later request holds the earlier one's prompt; LittleWhale's reminders in the middle of a conversation and dropped thoughts break that in some places. Without `--last-only` the same command sends all the others too, which takes hours: do that only when the analysis shows that it lacks them. After Ctrl+C, LWIE may go on reading the prompt it had begun, since it looks for a client that left only at the first token of the reply: `lwie stop` gives up after three minutes, and with a long prompt LWIE ends some minutes later **(unverified)**. See that it did with the last command of step 1. What was answered is never sent again, so the rest can follow on another day, with the same model and the same build of LWIE.

## 7. Before leaving the machine

```sh
cd ~/perplexity/batch-1
grep -h '"outcome"\|"requests"\|"completion_tokens"' run-*/run.json
ls run-*/environment
find . -name prompt.jsonl | wc -l            # with --last-only: one for each conversation, plus one for the probe
curl -s http://127.0.0.1:8080/v1/models || echo LWIE is stopped
cd .. && tar czf batch-1.tgz batch-1         # the copy to take along
```

Open each `run-N/environment/pong.html` in a browser once. The analysis needs no model and can be done elsewhere: [analysis/README.md](analysis/README.md).

## 8. Other tasks

The small programs, `zib` and `bqueue` are recorded with the command of step 5 and `--task <code> --strict-tools off`, one batch for each task, one batch after another. `--strict-tools off` has LittleWhale declare no tool strict; a begun batch goes on only with the value it was begun with. `--first-run` gives every batch numbers of its own, since a run's number is its seed and the analysis takes no name twice:

```sh
caffeinate -i node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --task hello-python --strict-tools off --runs 5 --first-run 1001 --no-replay --batch ~/perplexity/hello-python
node experiments/perplexity-signal/outcomes/check-task.mjs ~/perplexity/hello-python > ~/perplexity/hello-python.outcomes.jsonl
```

Before the first batch see which languages this Mac has; one that says nothing but an error is left out of the plan:

```sh
for tool in python3 node java cc c++ rustc bash; do echo "$tool: $($tool --version 2>&1 | head -1)"; done
node --test experiments/perplexity-signal/outcomes/*.test.mjs      # no failure; a skipped test names what is missing
```

The check prints a line for each run, such as `run-1001: passed` or `run-1002: failed: output`. It does not load the model and takes seconds for a small program, up to two minutes for an interpreter that hangs, and up to four for a queue that blocks in every case. Give it when no run is being recorded, since one job at a time is the rule of this Mac. `undecided: no-sanitizer` means that Apple's thread sanitizer did not run: `notes.sanitizer` in the line says why **(unverified)**. What the fields mean is in [outcomes/README.md](outcomes/README.md#the-other-tasks).

## 9. From a recorded batch to its figures

Everything after the check can be done away from the Mac. The example is `zib`; `$A` is the folder of the analysis, `$B` the batch, and `$W` a folder for what is written, outside the batch:

```sh
A=experiments/perplexity-signal/analysis; B=~/perplexity/zib-1; W=~/perplexity/zib-1-work; mkdir -p $W
caffeinate -i node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --task zib --strict-tools off --runs 30 --first-run 2001 --no-replay --batch $B
node experiments/perplexity-signal/outcomes/check-task.mjs $B > $W/outcomes.jsonl
node $A/blind-bundle.mjs --task zib --outcomes $W/outcomes.jsonl $B $W/to-mark
```

1. Give each annotator a folder `$W/to-mark/run-N` and nothing else; `HOW-TO-MARK-LINES.md` in it says what to write. Put the answers into `$W/marks`: `run-N.a.json` for each failed run, and for `zib` `run-N.rules.json` for every run. Put the file beside them: `mkdir -p $W/marks && cp $W/to-mark/run-*/run-*.py $W/marks/`, with the ending of the task's file.
2. Freeze the marks, before any value is looked at. It prints how many lines were marked, and names what is missing:

```sh
node $A/line-marks.mjs --task zib $W/marks $B $W/outcomes.jsonl
```

3. The figures. None of them needs the replay:

```sh
node $A/file-profile.mjs --task zib $B $W/outcomes.jsonl > $W/profile.json
node $A/rule-lines.mjs $B $W/outcomes.jsonl --marks $W/marks > $W/rule-lines.json
node $A/fault-line.mjs --task zib --explore $W/fault-line $W/marks $B $W/outcomes.jsonl
node $A/whole-runs.mjs --task zib $W/whole-runs $B $W/outcomes.jsonl
```

For a small program other than those below give its own code, leave `rule-lines.mjs` out, and mark only when runs fail; `file-profile.mjs` needs no marks. For `bqueue` the compiler and the sanitizer give marks of their own beside the annotators':

```sh
node $A/fault-line.mjs --task bqueue --machine --explore $W/machine-lines $B $W/outcomes.jsonl
```

`fizzbuzz-python` and the five tasks that [change one clause of it](tasks/README.md#fizzbuzz-with-one-clause-changed) are marked like `zib`: `run-N.rules.json` for every run with a file, and `run-N.a.json` only for a failed one. Each task is a batch, with run numbers that no other batch has, and `rule-lines.mjs` needs `--task`:

```sh
T=fizzbuzz-swap-python; B=~/perplexity/$T; W=~/perplexity/$T-work; mkdir -p $W/marks
caffeinate -i node experiments/perplexity-signal/launcher/launch.mjs --config experiments/perplexity-signal/launcher/mac.json --task $T --strict-tools adaptive --minutes 20 --runs 4 --first-run 1201 --no-replay --batch $B
node experiments/perplexity-signal/outcomes/check-task.mjs $B > $W/outcomes.jsonl
node $A/blind-bundle.mjs --task $T --outcomes $W/outcomes.jsonl $B $W/to-mark
cp $W/to-mark/run-*/run-*.py $W/marks/          # and the answers of the annotator beside them
node $A/line-marks.mjs --task $T $W/marks $B $W/outcomes.jsonl
node $A/rule-lines.mjs --task $T $B $W/outcomes.jsonl --marks $W/marks > $W/rule-lines.json
node $A/file-profile.mjs --task $T $B $W/outcomes.jsonl > $W/profile.json
```

`failed: habit` from the check means that the program prints the usual FizzBuzz.

The [explorations](analysis/README.md#explorations-of-a-line) score a line where the run first generated it, and with the white space before it, and say what its least sure token was; `reasoning-profile.mjs` looks at the [reasoning before the write](analysis/README.md#the-reasoning-before-the-write). `--until` keeps the runs above a number unread, for a batch that is still being recorded; without it every run is read. `$T` is the code of the task, `pong` too:

```sh
node $A/fault-line.mjs --task $T --explore --first-production --with-lead --peaks --until 359 $W/fault-line $W/marks $B $W/outcomes.jsonl
node $A/rule-lines.mjs --task $T --first-production --with-lead --peaks --until 359 $B $W/outcomes.jsonl --marks $W/marks > $W/rule-lines.json
node $A/reasoning-profile.mjs --task $T --until 359 $B $W/outcomes.jsonl > $W/reasoning.json
```

`--first-production` reads everything the runs generated, so it takes longer than the plain commands. `rule-lines.mjs` is for the tasks with rules.

Several batches of one task are given one after another, each with its outcomes. What the figures mean is in [analysis/README.md](analysis/README.md#other-tasks).

## 10. A batch with strict tools

This step is not for a batch recorded with `--strict-tools off`. Without that option LittleWhale declares its tools strict by itself, and goes on without when LWIE refuses them, so see first whether the batch is what it was meant to be:

```sh
node $A/strict-runs.mjs --write $W/not-strict.json $B
```

Goes well when `left_out` is empty. A run with `replies with status 400` went on without strict tools from there. The plain call is for a batch recorded with LittleWhale 1ffb2708 or later. An earlier one (a9793b5d, for one) declared none of its planner's tools strict, so for its batches the command is `node $A/strict-runs.mjs --aside planner --write $W/not-strict.json $B`; without `--aside planner` no run that reached the planner is strict there. When `left_out` is not empty, give `--leave-out $W/not-strict.json` to each command of step 9 that reads the outcomes, from `line-marks.mjs` on, and to `first-call.mjs`:

```sh
node $A/whole-runs.mjs --leave-out $W/not-strict.json $W/whole-runs $B $W/outcomes.jsonl
node $A/first-call.mjs --leave-out $W/not-strict.json $W/first-call $B
```

Those two lines are for a batch of Pong; `whole-runs.mjs` needs `--task <code>` for another.

## When a step fails

The reason is the line that starts with `stopped:`, also in `launcher.log` of the batch.

| What it says | What to do |
|---|---|
| `LittleWhale needs Node …`, `LittleWhale is not set up` | Step 1 |
| `The command that starts LWIE failed`, `LWIE listed no model within 20 minutes` | Read `lwie.log` in the batch and `~/.lwie/daemon.log`. Try `./lwie -m omnicoder -c 32768` in LWIE's folder by hand. Once it says `Ready`, leave it running and give the launcher's command again: it uses an LWIE that runs, and leaves it running. When several files match `omnicoder`, give the whole path: `--lwie-start "./lwie -m /path/to/model.gguf -c 32768"` |
| `is loaded with a context of …`, `has no model loaded` | `./lwie stop` in LWIE's folder, and the command again |
| `The probe was refused: …` with `token-scores` or `logprobs` | The build of LWIE has no token scores: another commit, or `./scripts/build` again |
| `thought: … Use --thought apart` | This LWIE gives the thought apart. Add `--thought apart` to every command from here on |
| `The probe found …` `text_bytes` | Look at `first_difference`, `tokens`, and `streamed` in the message. When only line breaks or marks around a thought or a call differ, no value is wrong: go on with `--ignore-check text_bytes`, and note it |
| `The probe found …` `token_count`, `token_ids`, `read_positions`, or `replay_prompt_tokens` | Stop. The values would not belong to the tokens. Keep the folder `probe/` and report it |
| `run N: error …`, with 0 requests | `run-N/littlewhale-server.log` and `detail` in `run.json` |
| `failed`, with refused requests | The `response.json` of the first number in `refused_requests` says what LWIE does not take |
| `lwie-gone` | `~/.lwie/daemon.log`. The launcher starts LWIE again before the next run, when it had started it |
| `bash said: … no sandbox backend is usable` | macOS did not let `sandbox-exec` run. The runs work without it, but the agents cannot run commands: decide before step 5, since it changes what is recorded |
| The terminal was closed or the Mac restarted | A run without `run.json` was cut off: move its folder away, and give the command again. If `curl http://127.0.0.1:8080/v1/models` still answers, `./lwie stop` first |
| A replay line with a problem | The replay goes on. Give the `replay` command again: a request that was refused is sent again. One whose check failed is not: delete its `replay/` folder first |
