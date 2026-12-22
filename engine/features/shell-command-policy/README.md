# shell-command-policy

## What it does

Software safeguards on what a shell call runs, independent of the permission rules: a command line is read into the commands it runs; a blocked command anywhere in it refuses the call; and the Python a `python -c` runs is screened for unsafe patterns. It also gives the commands of a line to the [permission rules](../permission-rules/README.md), which then match each one, and to the [risk classifier](../risk-classifier/README.md).

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `commandBlocklist` | select, per agent | `off`; `uncontained`: in a call that runs under OS isolation, a listed command is refused only when the sandbox does not decide its whole effect: `rm` in any form, `dd`, `chmod`, `chown`, the network commands, `eval`, `source`, and `.` run and ask nobody, and `kill`, `pkill`, and `killall` where a call can signal the run's own processes alone (os-sandbox's `ownShell`, or bubblewrap); a call without isolation is judged as under the next; `when-unisolated`: the list applies when a call runs without OS isolation, and under it the commands the sandbox contains (curl, wget, kill, source, `.`, chmod; pkill and killall off macOS) run while the rest stay blocked; `always` | when-unisolated | off | off | when-unisolated |
| `blockedCommands` | list | Command names refused anywhere in a line | Unsloth Studio's list | [] | [] | Unsloth Studio's list (with its Windows additions on Windows) |
| `codeSafetyScreen` | toggle, per agent | Screen the code of each `python -c` | on | off | off | on |

Whether a call runs under OS isolation is the [os-sandbox](../os-sandbox/README.md) feature's to say; without it, no call does.

Texts the model reads ([`rule.mjs`](rule.mjs), [`screen.mjs`](screen.mjs)), each prefixed `Error: ` by DeepSeek Harness:

- `Blocked command(s) for safety: curl, sudo`
- for any `rm` but one plain `rm` of named files: `Blocked command(s) for safety: rm. Approval allows only one plain rm naming each file, e.g. rm notes.txt old.log. Recursive deletion (-r, -R, -rf, --recursive) is never allowed, nor are globs, pipes, xargs, chained commands or $ expansion.`
- `unsafe code detected (os.system() invokes blocked command(s): rm). Please remove unsafe patterns from your code.`

Under `uncontained`, one line that says why and what to do instead, by `staysRefusedText`:

- `Nothing of this command was run: sudo needs administrator rights, which commands do not have here. Run the command without it, and install into the project folder.` (also `su`, `doas`, `pkexec`, `passwd`)
- `… open would act on the user's own screen. Look at a page with your browser tool, if you have one, and at a file by reading it.` (also `osascript`; in no preset's list)
- `… shutdown acts on the user's whole computer. Leave it out and run the rest.` (also `reboot`, `halt`, `poweroff`, `mount`, `umount`, `mkfs`, `fdisk`, and `launchctl`, which is in no preset's list)
- `… ls may not be run in this harness. Leave it out and run the rest.` (any other name on the list)

Otherwise, a plain `rm a.txt b.log` asks the user (`bash wants to delete a.txt, b.log.`) and runs when approved.

Behaviors: `blocked-unisolated`, `plain-rm`, `contained-rm`, `pipeline`, `unsafe-python`, `parts-to-rules`.

## How it works

- [`parse.mjs`](parse.mjs) reads a line into simple commands: lists and pipelines, quotes, `$(…)`, backticks, `<(…)`, heredocs (skipped as data), comments, assignments and redirections (dropped), keywords, `bash -c` and its kin (read to depth 3), `find -exec`, and wrappers (`env`, `sudo`, `xargs`, `timeout`, `nice`, `nohup`, …), whose started command is named too.
- [`plugin.mjs`](plugin.mjs), at the root, provides `littlewhaleShellCommands` (`parse(text)`, `parts(text)`), and on `tools/pre-execute` of a tool that declares `commands` applies the blocklist and the screen. The screen runs [`screen.py`](screen.py) with `python3 -I`, which parses the code with Python's own `ast` and runs nothing; code that does not parse passes, so the interpreter reports its own SyntaxError.
- A call of a [tool alias](../tool-aliases/README.md) is judged as the call of its target it makes, with the mapped arguments ([`callAsDeclared`](../../definition/arguments.mjs), from each agent's tool declarations that compile gives the feature by preset, `declarations(agent)`): an alias of `bash` making `rm -rf {path}` is refused by the blocklist before anyone is asked about it.
- The permission rules' plugin and the risk classifier's look the service up when it is mounted.

## What it took from which project

- Unsloth Studio (AGPL-3.0, commit 2453070, `tools.py`): the blocked lists, the contained commands, the approved plain-`rm` form and its texts, and a reduced code screen (shell escapes to blocked or non-literal commands, signal and timer tampering, metadata hosts) with its descriptions.
- Kilo Code (MIT, commit 7c44bcc): splitting a line into the commands the rules match (`tool/shell.ts`).

## Limits

- The reader expands nothing: a command named by a variable (`$CMD x`) is not known; a glob at command position (`/bin/r? x`) is matched against the list.
- The screen covers a subset of Studio's checks (no exception-swallowing loops, no network-call analysis beyond metadata hosts), only `python -c`, and needs `python3`; without it, code is not screened.
- `os.system("ls")` with a literal, unlisted command passes, as in Studio.
- An "always" answer saves each command's text; Kilo Code's arity prefixes (`git checkout *`) are not used.
