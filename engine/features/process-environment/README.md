# process-environment

## What it does

What the processes an agent's tools start get: their environment variables and their resource limits. Credential-shaped variables never reach them, under either choice and at every sandbox level. The [os-sandbox](../os-sandbox/README.md) feature's launcher applies it to every launch; mounted without that feature, it does nothing and a note says so.

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `childEnvironment` | select, per agent | `scrubbed-parent`: the runtime's own variables less credentials; `allowlist`: PATH, the locale, USER, SHELL, a dumb terminal, Python's output settings, DeepSeek Harness's `DSH_*` facts, HOME = the environment's `.littlewhale/home` | allowlist | scrubbed-parent | scrubbed-parent | allowlist |
| `ownInstalls` | toggle, per agent | Under `allowlist`, `npm install -g`, `pnpm add -g`, `pip install`, and `gem install` install into HOME's `.local`, and its programs, with those of `cargo install` and `go install`, come first on the PATH (`installVariables`) | off | off | off | off |
| `extraEnv` | list, per agent | `NAME=value` entries every command gets; a credential-shaped one is left out | [] | [] | [] | [] |
| `memoryLimitGb` | number 1–4096, or none | Address space (Linux only) | 8 | none | none | 8 |
| `fileSizeLimitMb` | number 1–1048576, or none | Largest file written | 4096 | none | none | 4096 |
| `maxProcesses` | number 16–100000, or none | Processes of the user | 10000 | none | none | 10000 |
| `cpuSeconds` | number 1–86400, or none | CPU time | 600 | none | none | 600 |
| `openFiles` | number 64–1048576, or none | Open files | 16384 | none | none | 16384 |

Under `allowlist`, HOME is the environment's `.littlewhale/home`, a folder of its own inside the engine's folder, made with mode 0700 before each launch that needs it: programs keep their own files in HOME (npm's `.npm` cache, macOS's `Library`, git's `.gitconfig`), and with HOME at the environment's root they would land in the project, where an agent reviewing its change, or a tool that publishes the working folder's changes, would take them for the project's; those tools leave the engine's folder out, and the folder keeps itself out of git ([`own-folder.mjs`](../../own-folder.mjs)). Under `scrubbed-parent` HOME stays the user's home. Under both choices TMPDIR is the environment's `.littlewhale/tmp`, `XDG_RUNTIME_DIR` is the environment's runtime folder (a short private folder in `/tmp` for sockets, which the [os-sandbox](../os-sandbox/README.md#how-it-works) launcher makes; a parent's own `XDG_RUNTIME_DIR` never passes), and every launch sets `umask 077`. A limit above the system's hard limit is lowered to it. A process stopped by the CPU or file-size limit gets a note in the result, such as `[the command was stopped: it used more than 1 seconds of CPU time, this agent's limit]`.

Behaviors: `no-credentials`, `allowlist-home`, `dotenv-ignored`, `file-size-limit`, `cpu-limit`, `own-installs`, `extra-env`, `node-variables`.

Besides these options, whoever opens a node may give every command of it variables, in the request's `environment.variables` ([api.md](../../docs/api.md)); an `extraEnv` entry of the same name replaces one. The Web interface gives a run in a git checkout its commits' author and committer so. `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, and `GIT_AUTHOR_DATE` are not taken for credentials, though their names hold `AUTH`.

## How it works

[`rule.mjs`](rule.mjs) decides which variables pass (`isSecretName`, `isSecretValue`, `childEnvironment`) and writes the bash prelude that sets the limits (`limitPrelude`, process count last, since a subshell may not start once it is set). [`plugin.mjs`](plugin.mjs) provides `littlewhaleProcessEnvironment.launch(preset, { facts, network, runtime })`, which the launcher (and the [mcp](../mcp/README.md) feature, for a local server) calls for each launch; it makes the allowlist's home folder (`privateHomeOf`) when the agent's choice needs it. The plugin adds the limit note on `tools/post-execute`. The runtime itself starts outside the environment folder with an environment scrubbed by the host ([`host/process.mjs`](../../host/process.mjs)), so a `.env` file in the environment reaches neither it nor its children.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070, `tools.py`): `_build_safe_env`, the secret names, prefixes, markers, kept names, credential-URL and connection-string patterns, the credential-location names, the limits and their values. DeepSeek Harness (MIT): the `KEY` marker of `SENSITIVE_ENV_PATTERN` and the terminal overrides of `bash-local`.

## Limits

- The memory limit is not enforced on macOS (RLIMIT_AS does not work there; Unsloth Studio uses a watchdog this feature does not have), and `auto` (the larger of 8 GiB and half the machine's memory) is not offered: the presets give 8.
- The process limit counts every process of the user, as the system does.
- An approved escalation (os-sandbox) runs its command as DeepSeek Harness does, with DeepSeek Harness's own scrubbed environment and no limits.
- On Windows nothing is applied.
- The home folder is never removed or emptied: an agent's later commands, and later nodes on the same environment, find what programs kept there, as they would in a real home.
