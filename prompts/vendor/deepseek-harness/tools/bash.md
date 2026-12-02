---
name: bash tool
source: packages/shell/tool-bash/src/index.ts:414, packages/shell/tool-bash/src/index.ts:121, packages/sandbox/sandbox/src/escalation.ts:129
kind: tool
used: Registered by the tool-bash plugin so the model can run one-shot bash commands; parameters vary with background jobs, timeout promotion, and sandbox escalation.
---

Execute a bash command (`bash -c`) and return its stdout/stderr. Each call runs in a fresh shell; pass `workdir` instead of using `cd`. Managed `$DSH_*` variables expose current harness environment facts. Long output is truncated to its tail; the full output is saved to a file whose path is reported when available. Provide `description` before `command` in the arguments. Before any delete or move, verify that the resolved absolute target path is the intended one; never run it against a computed path you have not checked. An unset variable expands to an empty string, so guard variables in such paths with `${VAR:?}`. Commands may run under a file sandbox; a blocked file operation is reported as `[sandbox: file access denied under <mode> mode]`, a policy denial: do not retry another way.

## Parameters

- description: Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI). Examples: "ls" → "List files in current directory"; "git status" → "Show working tree status"; "npm install" → "Install package dependencies".
- command: The bash command to execute.
- timeoutMs (when background jobs are available and promoteOnTimeout is on, the default): Timeout in milliseconds. The executor applies its configured default and cap; on expiry the command moves to the background as a job instead of being killed.
- timeoutMs (otherwise): Timeout in milliseconds. The executor applies its configured default and cap, and kills the command on expiry.
- workdir: Working directory for this command. Defaults to the session workspace; a relative path is resolved against it.
- run_in_background (when background jobs are available: a job registry is mounted and enableRunInBackground is not false): Run in the background and return a job id immediately (collect with job_output, stop with job_kill). No timeout applies.
- sandbox_permissions (when the mounted executor confines with a sandbox mode; one of: workspace-write, danger-full-access): The narrowest wider sandbox mode for a one-shot retry of the exact command the sandbox just denied; the retry asks the user for approval.
- justification (when the mounted executor confines with a sandbox mode): Required with sandbox_permissions: one sentence for the user explaining why this exact command needs the wider access. Use the language of the user’s current request.
