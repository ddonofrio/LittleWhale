# os-sandbox

## What it does

The OS sandbox shell commands run under, and the engine's launcher. Its plugin replaces DeepSeek Harness's `dsh-sandbox-local` as the `sandbox` service, so every command DeepSeek Harness's shell executor runs is wrapped here: in the environment the [process-environment](../process-environment/README.md) feature builds, with its resource limits, under the backend's profile for the agent's level, and with the network the [network-egress](../network-egress/README.md) feature gives it.

What the engine promises at each level, as tested on macOS:

| Level | Writes | Reads | Network | Without a backend |
|---|---|---|---|---|
| `os-required` | Only inside the environment folder (its `.littlewhale/tmp` is TMPDIR, and under process-environment's `allowlist` its `.littlewhale/home` is HOME) and in the environment's runtime folder (`XDG_RUNTIME_DIR`, a short private folder in `/tmp` for sockets); not `/tmp` itself, not the user's temporary folder, nowhere else | Everything, or the environment and the system's folders (`sandboxReadScope`) | As network-egress says; under its proxy modes, only the proxy | The call fails with `SANDBOX_UNAVAILABLE`; nothing runs |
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

Behaviors: `required-unavailable`, `preferred-fallback`, `read-scope`, `writes-inside-only`, `runtime-folder`, `git-read-only`, `escalation-off`, `host-channel`, `outside-hard-links`, `scan-incomplete`, `launch-record`.

## How it works

- [`feature.mjs`](feature.mjs) turns off the platform's `sandbox` row (`dsh-sandbox-local`) and mounts [`plugin.mjs`](plugin.mjs) at the root with each agent's options, and adds the [gateway transform](gateway.mjs).
- The plugin provides `sandbox` (DeepSeek Harness's `SandboxProvider.confine`): it learns each session's agent from `agent/request` and `tools/pre-execute`, asks `littlewhaleProcessEnvironment` and `littlewhaleEgress` for their parts when those features are mounted, and returns the argv [`launch.mjs`](launch.mjs) builds: `/usr/bin/env` with the environment, the runner (`/usr/bin/sandbox-exec -p <profile>` or `bwrap …`), a bash prelude with the limits and `umask 077`, then the command. It reports the backend's denial and runner-failure texts, so DeepSeek Harness's `[sandbox: file access denied …]` marker and `SANDBOX_UNAVAILABLE` work as before.
- **The runtime folder** ([`runtime-folder.mjs`](runtime-folder.mjs)): at its first launch the launcher makes the environment's runtime folder, `/tmp/lw-run-<10 hex of a SHA-256 of the environment's real path>` (`/private/tmp/…` on macOS, 29 characters), with mode 0700, and every launch of the environment shares it. `XDG_RUNTIME_DIR` names it to each launch at every level on POSIX hosts, so programs that need a socket with a short path (the engine's own bridge among them, when an agent runs LittleWhale's tests) have one: a socket path is limited to about 100 bytes, which an environment's `.littlewhale/tmp` passes once a user's or an environment's name is not short. Under OS isolation the profile lets a launch read and write it (bubblewrap binds it after its fresh `/tmp`); `/tmp` itself stays unwritable. An existing folder at that name is used only when it is a folder, not a link, and the current user's (its mode is set back to 0700); otherwise, as when someone else made the name first, the launcher makes a fresh folder with a random name (`mkdtemp`, `/tmp/lw-run-XXXXXX`) for its node, and writes why to stderr. When `/tmp` cannot be written at all (the engine itself runs under another sandbox), the folder is made in the one the engine's own `XDG_RUNTIME_DIR` names; when that fails too, launches get no `XDG_RUNTIME_DIR`, and the parent's never passes. Under `software` and `off` the folder is made and named too: there the parent's own folders are reachable anyway, and the variable is the same at every level.
- It provides `littlewhaleSandbox` (`isolated(exec)`, `planOf(exec)`): the permission-modes `off` mode and the shell-command-policy feature read whether a call runs under OS isolation.
- [`profile.mjs`](profile.mjs) builds the Seatbelt profile (allow by default, deny every write, grant the environment, the devices, and `xcrun`'s cache; deny reading the homes, volumes, and `/private/var` and `/private/tmp` except the environment and a few system paths; deny `.git` writes; deny outbound IP except the proxy's port) and the bubblewrap arguments.
- On `tools/pre-execute` of a tool that declares `commands`, it refuses escalation parameters under `escalation: off`, checks the environment (below), and asks before a git command that changes `.git`. On `tools/post-execute` it records the launch (`plugin:littlewhale/os-sandbox`, `{ kind: "launch", call, tool, requested, effective, backend, limitations }`) and adds the fallback note.
- **The environment scan** ([`scan.mjs`](scan.mjs)) runs before a shell call at any level but `off`. A socket, pipe, device, nested mount, or unreadable folder refuses the call (the runtime folder is outside the environment and is not scanned: sockets belong there); regular files hard-linked from outside are counted and handled as `outsideHardLinks` says. The scan is bounded by 50,000 entries or 5 seconds (Unsloth Studio's budget), and one scan's answer is reused for 60 seconds, so a node walks its folder at most once a minute whatever the number of calls; the calls in between cost nothing. A tree past the bound is reported as not fully scanned: the call runs, the user is told once, and each launch record carries `workdir_scan_incomplete`. Measured on this machine (an Apple-silicon Mac, APFS): a tree of 50,000 files hard-linked from a store is cut at the bound in about 0.2 seconds, and walked whole in about 0.2 seconds when the bound allows; the test that builds it is in [`rule.test.mjs`](rule.test.mjs).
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
- The runtime folder is never removed: launches of the same environment, in any node, share it, and the system clears `/tmp` (macOS at every restart). A socket a crashed command leaves there stays until then; it stops nothing.
- Past 50,000 entries the rest of the folder is not checked; the notice and the record say so.
- Grants an approved git command gets are keyed by its call; the escalation is per call, never saved.
