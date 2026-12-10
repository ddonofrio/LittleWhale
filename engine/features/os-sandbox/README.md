# os-sandbox

## What it does

The OS sandbox shell commands run under, and the engine's launcher. Its plugin replaces DeepSeek Harness's `dsh-sandbox-local` as the `sandbox` service, so every command DeepSeek Harness's shell executor runs is wrapped here: in the environment the [process-environment](../process-environment/README.md) feature builds, with its resource limits, under the backend's profile for the agent's level, and with the network the [network-egress](../network-egress/README.md) feature gives it.

What the engine promises at each level, as tested on macOS:

| Level | Writes | Reads | Network | Without a backend |
|---|---|---|---|---|
| `os-required` | Only inside the environment folder (its `.littlewhale/tmp` is TMPDIR); not `/tmp`, not the user's temporary folder, nowhere else | Everything, or the environment and the system's folders (`sandboxReadScope`) | As network-egress says; under its proxy modes, only the proxy | The call fails with `SANDBOX_UNAVAILABLE`; nothing runs |
| `os-preferred` | As `os-required` | As `os-required` | As `os-required` | Runs with software safeguards only; the result says so; the record says `software` |
| `software` | Not confined by the OS | Not confined | Proxy variables only | — |
| `off` | Not confined | Not confined | Proxy variables only | — |

A shell's working folder outside the environment is refused by the [environment](../environment/README.md) feature, not here; under OS isolation such a folder would in any case be read-only.

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `sandbox` | select, per agent | `off`, `software`, `os-preferred`, `os-required` | os-required | os-required | off | os-preferred |
| `sandboxReadScope` | select, per agent | `all`, `environment-and-system` | environment-and-system | all | all | environment-and-system |
| `gitReadOnly` | toggle, per agent | The environment's `.git` is not writable | off | off | on | off |
| `outsideHardLinks` | select, per agent | What shell calls do when the environment holds regular files hard-linked from outside it (as pnpm links `node_modules` from its store): `ignore`; `notice`: run, and tell the user once per node how many and one example; `refuse` (Unsloth Studio refuses the launch, with no exception but its own staged links) | notice | ignore | ignore | refuse |
| `escalation` | select, per agent | `off`: the model is not offered `sandbox_permissions`/`justification`, and a call using them is refused; `ask`: DeepSeek Harness's escalation asks the user, and with `gitReadOnly` a git command that changes the repository asks first (Kilo Code) | off | ask | ask | ask |

```js
options: { "os-sandbox": { sandbox: "os-preferred", sandboxReadScope: "environment-and-system" } }
```

Texts the model reads, from [`rule.mjs`](rule.mjs): the fallback note (`OS isolation is unavailable on this host. Commands still run, with software safeguards only and no OS isolation.`), the host-channel refusal (`this command was not run: the environment folder contains a device or IPC node: <path>. …`), the hard-link refusal, and the escalation refusal. The user is told, once per node, of files hard-linked from outside (`The environment holds 3 files hard-linked from outside it (such as …)…`) and of a tree too large to scan. The user is asked `bash wants to change the git repository (.git is read-only in the sandbox): <command>`.

Behaviors: `required-unavailable`, `preferred-fallback`, `read-scope`, `writes-inside-only`, `git-read-only`, `escalation-off`, `host-channel`, `outside-hard-links`, `scan-incomplete`, `launch-record`.

## How it works

- [`feature.mjs`](feature.mjs) turns off the platform's `sandbox` row (`dsh-sandbox-local`) and mounts [`plugin.mjs`](plugin.mjs) at the root with each agent's options, and adds the [gateway transform](gateway.mjs).
- The plugin provides `sandbox` (DeepSeek Harness's `SandboxProvider.confine`): it learns each session's agent from `agent/request` and `tools/pre-execute`, asks `littlewhaleProcessEnvironment` and `littlewhaleEgress` for their parts when those features are mounted, and returns the argv [`launch.mjs`](launch.mjs) builds: `/usr/bin/env` with the environment, the runner (`/usr/bin/sandbox-exec -p <profile>` or `bwrap …`), a bash prelude with the limits and `umask 077`, then the command. It reports the backend's denial and runner-failure texts, so DeepSeek Harness's `[sandbox: file access denied …]` marker and `SANDBOX_UNAVAILABLE` work as before.
- It provides `littlewhaleSandbox` (`isolated(exec)`, `planOf(exec)`): the permission-modes `off` mode and the shell-command-policy feature read whether a call runs under OS isolation.
- [`profile.mjs`](profile.mjs) builds the Seatbelt profile (allow by default, deny every write, grant the environment, the devices, and `xcrun`'s cache; deny reading the homes, volumes, and `/private/var` and `/private/tmp` except the environment and a few system paths; deny `.git` writes; deny outbound IP except the proxy's port) and the bubblewrap arguments.
- On `tools/pre-execute` of a tool that declares `commands`, it refuses escalation parameters under `escalation: off`, checks the environment (below), and asks before a git command that changes `.git`. On `tools/post-execute` it records the launch (`plugin:littlewhale/os-sandbox`, `{ kind: "launch", call, tool, requested, effective, backend, limitations }`) and adds the fallback note.
- **The environment scan** ([`scan.mjs`](scan.mjs)) runs before a shell call at any level but `off`. A socket, pipe, device, nested mount, or unreadable folder refuses the call; regular files hard-linked from outside are counted and handled as `outsideHardLinks` says. The scan is bounded by 50,000 entries or 5 seconds (Unsloth Studio's budget), and one scan's answer is reused for 60 seconds, so a node walks its folder at most once a minute whatever the number of calls; the calls in between cost nothing. A tree past the bound is reported as not fully scanned: the call runs, the user is told once, and each launch record carries `workdir_scan_incomplete`. Measured on this machine (an Apple-silicon Mac, APFS): a tree of 50,000 files hard-linked from a store is cut at the bound in about 0.2 seconds, and walked whole in about 0.2 seconds when the bound allows; the test that builds it is in [`rule.test.mjs`](rule.test.mjs).
- [`gateway.mjs`](gateway.mjs) removes `sandbox_permissions` and `justification` from every tool schema of a request whose agent has `escalation: off` (the plugin marks it with the `sandboxEscalation` request field on `llm/stream`).
- `LITTLEWHALE_SANDBOX_BACKEND=none` in the engine's environment makes the runtime take the host as one without a backend; the end-to-end tests use it.

## What it took from which project

- DeepSeek Harness (MIT): the `sandbox` service contract, the Seatbelt profile's shape, the denial dialects, `SANDBOX_UNAVAILABLE`, and the escalation flow of its tools, unchanged.
- Unsloth Studio (AGPL-3.0, commit 2453070, `os_sandbox.py`, `sandbox_macos.py`, `sandbox_linux.py`): the levels (`auto` is `os-preferred`, `required`, `software`, `full` is `off`), the launch record and its limitations, the fallback note, the read roots and devices, the proxy-only outbound rule, and the environment scan with its budget and wording.
- Kilo Code (MIT, commit 7c44bcc): `.git` read-only, and the git subcommands that change a repository (`kilocode/sandbox/git.ts`), which ask under escalation.

## Limits

- **Tested on macOS only.** On Linux the launcher uses bubblewrap when `bwrap` is installed (`profile.mjs bwrapArgs`); it is unit-tested for its arguments and never run by the suite. There, the proxy modes rely on the proxy variables alone (the network namespace is not unshared, as the proxy listens on the host's loopback), and `deny` unshares the network. On Windows there is no backend: `os-required` refuses every command, `os-preferred` falls back, and no environment or limit is applied to `pwsh`.
- The Seatbelt profile allows by default: it confines writes, reads under the narrow scope, and outbound IP; process information, Mach services, and IPC stay open (Unsloth Studio's own profile denies by default).
- Under the narrow read scope, `/opt` is denied except Homebrew's and MacPorts' folders; a tool installed elsewhere under `/opt` or in a home folder cannot be read.
- A command DeepSeek Harness's escalation approves runs as DeepSeek Harness runs it, unconfined and without this launcher's environment and limits.
- A socket or pipe that appears in the folder is found at the next scan, up to a minute later.
- Past 50,000 entries the rest of the folder is not checked; the notice and the record say so.
- Grants an approved git command gets are keyed by its call; the escalation is per call, never saved.
