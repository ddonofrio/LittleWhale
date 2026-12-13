# code

## What it does

Tools that run code:

- `run_code`, DeepSeek Harness's programmatic tool calling: the model writes a TypeScript program that calls the agent's other tools as functions, several in one step, and sees only what the program inspects. Its library entry is [`tools/vendor/deepseek-harness/code/run-code.json`](../../../tools/vendor/deepseek-harness/code/run-code.json), its description [`prompts/vendor/deepseek-harness/tools/run-code.md`](../../../prompts/vendor/deepseek-harness/tools/run-code.md).
- `python`, Unsloth Studio's: the model's Python code runs as a sandboxed process in the session's working folder, and the model reads what it printed. Its library entry is [`tools/vendor/unsloth-studio/code/python.json`](../../../tools/vendor/unsloth-studio/code/python.json), its description the sandboxed variant of [`prompts/vendor/unsloth-studio/tools/python.md`](../../../prompts/vendor/unsloth-studio/tools/python.md) for the platform.

## How to use it

### python

Name `python` in an agent's tools. It needs `python3` or `python` on the PATH; without either, it is not offered and the node's notes say `The tool python is not offered to Lead: it needs one of the programs python3, python, and this machine has none on its PATH.`

The model calls `python({ code })`. The result is what the program printed, stdout and stderr together in the order written; `Exit code N:` leads it when the program failed; `(no output)` when it printed nothing. A program past 300 seconds (Studio's `_EXEC_TIMEOUT`) is killed with everything it started, and the model reads what it printed, then `Execution timed out after 300 seconds.` With the [tool-call-timeout](../../features/tool-call-timeout/README.md) feature mounted, a shorter `toolTimeout` stops the program first and the model reads that feature's error. Past 8 MiB of output only the last 64 KiB are kept, with a line saying how much was left out; what the model reads of the rest is the [tool-result-limits](../../features/tool-result-limits/README.md) feature's to bound, like any result.

Texts: `No code provided.` for empty code; ``the code's `# coding:` line would make Python run different source than was written. Remove the coding line and run it again.`` for a coding line naming an encoding that would decode the script differently; with the shell-command-policy feature, `unsafe code detected (…). Please remove unsafe patterns from your code.` Each failure reaches the model with DeepSeek Harness's leading `Error: `.

The files a run created or changed (at most 25) reach the client as a `show` event of files ([api.md](../../docs/api.md#show-events)), each with its absolute path, a media type guessed from its name, no description, and its size, so it can offer them to the user, as the description promises the model.

| Class | Test |
|---|---|
| `valid` | A program prints a sum and a file's text, in the environment folder |
| `created-files` | A program writes `report.csv` and `out/plot.png`; the `show` event lists both and the scratch script is gone |
| `packages` | A first run writes a module into `PIP_TARGET`, a second imports it |
| `invalid-arguments` | A call without `code` is an error naming it |
| `failure` | A program that raises: `Exit code 1:` and its traceback; empty code: `No code provided.` |
| `boundary` | With shell-command-policy, code that runs `rm` through `os.system` is refused and nothing runs; under os-sandbox `os-required` with process-environment, a write to `/tmp` fails, one in the environment lands, `HOME` is the environment's `.littlewhale/home` and `TMPDIR` its `.littlewhale/tmp` |
| `limits` | With tool-result-limits, a long output is cut and saved in the environment; with tool-call-timeout at 2 s, a sleeping program is stopped and its process is gone |
| `unavailable` | With only Node's folder on the PATH, the tool is not offered and the note says why |
| `live` | A live small model computes a sum of squares with Python |

### run_code

`run_code` is a way of presenting an agent's tools, so the [tool-presentation](../../features/tool-presentation/README.md) feature turns it on:

```js
agents: [{ id: "coder", tools: ["read", "grep", "bash"], … }],
agentOptions: { coder: { "tool-presentation": { toolPresentation: "ptc" } } }
```

The model then calls `run_code({ code, description, timeoutMs? })`, and inside the program `await tools.read({ file_path: "a.txt" })`, `inspect(…)`. Naming `run_code` in an agent's tools under `native` presentation offers nothing, and the node's notes say: `The tool run_code is not offered to Coder: its tools are presented natively. Set tool presentation to programs (ptc) for Coder to give it run_code over its other tools.`

| Class | Test |
|---|---|
| `valid` | A program reads two files through its `read` binding; the result holds what it inspected |
| `invalid-arguments` | A call without `description` is an error naming it |
| `failure` | A program that throws is `code run failed` with its message |
| `boundary` | A program sees no binding for a tool the agent lacks (`glob` beside `grep`), and a direct call to `grep` is refused |
| `limits` | At one nested call a minute (a test feature sets `ptcLimits`), a program given a minute may make one nested call; the second stops it |
| `live` | A live small model reads a file through a program |

## How it works

### python

[`python-plugin.mjs`](python-plugin.mjs) registers the tool in the agent's preset (compile mounts it with the environment folder and the agent's screen setting). For each call it:

1. refuses empty code and a coding line that would change the source ([`python.mjs`](python.mjs) `codingAllowed`);
2. when the [shell-command-policy](../../features/shell-command-policy/README.md) feature is part of the harness and its `codeSafetyScreen` is on for the agent, screens the code with that feature's `screenCode` (screen.py, against its `blockedCommands`) and refuses unsafe code;
3. writes the code to `littlewhale_exec_<hex>.py` in the session's working folder (the `workingDirectory` service's, else the environment), so earlier helpers stay importable, as Studio writes `studio_exec_*.py`;
4. builds `/usr/bin/env PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8 MPLBACKEND=Agg PIP_TARGET=<packages> PYTHONPATH=<packages> [PYTHONNOUSERSITE=1] <python> -u <script>`, where `<packages>` is the session's folder `.littlewhale/python-packages/<session>` in the environment, and asks the `sandbox` service to wrap it under the session's policy (`sandboxPolicy.resolve`). With the [os-sandbox](../../features/os-sandbox/README.md) feature mounted, that service is its launcher, which sets the [process-environment](../../features/process-environment/README.md) feature's variables and limits and the [network-egress](../../features/network-egress/README.md) feature's proxy, and confines the process under the agent's level; a level the host cannot give fails the call with `SANDBOX_UNAVAILABLE`, and a fallback adds os-sandbox's note to the result. Without it, DeepSeek Harness's own sandbox wraps the process;
5. runs it with no input, its process group killed on the time-out or a cancel ([`python-run.mjs`](python-run.mjs)), compares the working folder before and after ([`python-files.mjs`](python-files.mjs): dot folders, `node_modules`, `__pycache__`, and virtual environments skipped, four segments deep, 2,000 files or folders at most), emits the `show` event, removes the script, and returns the result.

### run_code

[`executor.mjs`](executor.mjs) is the program executor of a preset whose agents are presented as programs; [runtime/tool-surface.mjs](../../runtime/tool-surface.mjs) installs it in place of the native one, so the preset still has one executor. DeepSeek Harness's own PTC executor is not mounted: it binds every tool registered in the scope, under registered names, so a program could reach a tool the agent was not given. Instead:

- `describe` offers only `run_code`;
- the system prompt's sections are DeepSeek Harness's PTC-only notice and the SDK rendered by its `renderToolsSdk` over the surface's tools, under their library ids ([`surface.mjs`](../../runtime/surface.mjs) `boundDefinitions`);
- `run_code` is DeepSeek Harness's public `createRunCodeTool` over those same definitions, so a program's nested calls go through the tool pipeline with pre-execute policy (the environment rule included, which sees the library id), approvals, guards, and `tool/ptc-dispatch` logs. One program tool is built for each distinct set of definitions and reused;
- a direct call to any other tool gets DeepSeek Harness's refusal.

The program runtime is the root's `ptc-runtime` row (`@deepseek-ai/dsh-ptc-runtime-node`, persistent REPL, 120 s by default and 600 s at most). Nested calls: 1024 a minute of the program's time-out, 10 at once (DeepSeek Harness's defaults); a feature may set another rate with the executor setting `ptcLimits: { maxSubCallsPerMinute }`. The agent's own limit on calls at once (tool-call-parallelism) applies to its `run_code` calls.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070), `studio/backend/core/inference/tools.py`, for `python`: `_python_exec` (the scratch script, `-u`, merged output, `Exit code N:`, `(no output)`, `No code provided.`, the coding-line refusal, cancel), `_timed_out_result`, `_drain_process_output` (the 8 MiB head and 64 KiB tail), `_created_file_sentinels` and `_snapshot_workdir_views` (what counts as a created file, 25 at most), `_EXEC_TIMEOUT`, `MPLBACKEND=Agg` from `_build_safe_env`, and `os_sandbox.py` `with_session_packages`; the description is the sandboxed variant of its prompt. The code screen and the launcher are the shell-command-policy and os-sandbox features' ports of Studio's.

DeepSeek Harness's `tool-executor-ptc` (MIT): `createRunCodeTool`, `renderToolsSdk`, the texts of `run_code`'s description, the PTC-only notice, the refusal of a direct call, and the limits. No code was copied; the texts are quoted in `executor.mjs` with their source lines.

## Limits

### python

- The session's packages use pip's `--target` layout (`PIP_TARGET`); Studio uses a prefix layout through its own `sitecustomize`. Scripts pip installs are not put on the PATH.
- Studio's remapping of `/mnt/data` and other code-interpreter paths onto the working folder, its hint when such a path is missing, its credential-path refusal, and its memory and file-size notes are not ported; the full-access description variants, which describe the remapping, are not used.
- The os-sandbox feature's environment scan and launch record cover the tools that declare `commands`; a python run is wrapped by its launcher but not scanned or recorded.
- A coding line is accepted only when it names UTF-8, or an ASCII-compatible encoding for ASCII code; Studio also writes other encodings that round-trip.
- Created files are compared by modification time and size, without Studio's content hashes on coarse-timestamp volumes, and a run in a folder another call is changing at the same time may report that call's files.
- The time-out is Studio's fixed 300 seconds; a shorter one comes from the tool-call-timeout feature, whose error then replaces the partial output.

### run_code

- DeepSeek Harness's host reset of a program's environment (`PtcExecutor.reset`) is not offered.
- Each set of definitions an agent's program tool is built for keeps its listeners until the node closes.
- Two presets presented as programs each register sections under DeepSeek Harness's names `tools:ptc-only` and `tools:sdk`; each renders only for its own agents.
