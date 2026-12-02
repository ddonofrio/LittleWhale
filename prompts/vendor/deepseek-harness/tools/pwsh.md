---
name: pwsh tool
source: packages/shell/tool-pwsh/src/index.ts:429, packages/shell/tool-pwsh/src/index.ts:152, packages/sandbox/sandbox/src/escalation.ts:129
kind: tool
used: Registered by the tool-pwsh plugin so the model can run one-shot PowerShell commands; description and parameters vary with the Windows sandbox, background jobs, and timeout promotion.
---

Execute a PowerShell command (`pwsh -Command`) and return its stdout/stderr. Each call runs in a fresh pwsh process; pass `workdir` instead of using `cd`. Paths use native Windows form (`C:\...`); read environment variables with `$env:NAME`. Managed `$env:DSH_*` variables expose current harness environment facts. Long output is truncated to its tail; the full output is saved to a file whose path is reported when available. On Windows a force-killed command settles as `[exit code: 1]` without a signal marker — treat it as an interruption, not a command failure. Provide `description` before `command` in the arguments. Before any delete or move, verify that the resolved absolute target path is the intended one; never run it against a computed path you have not checked. Do not assign to automatic variables such as `$HOME`; variable names are case-insensitive, so `$home` is the same read-only variable. Commands may run under a file sandbox; a blocked file operation is reported as `[sandbox: file access denied under <mode> mode]`, a policy denial: do not retry another way.

## When a confining (Windows sandbox) executor is mounted

Appended to the description above:

 Under the Windows sandbox, read-only pwsh runs in PowerShell ConstrainedLanguage mode, while workspace-write stays in FullLanguage unless host policy says otherwise. In read-only, prefer cmdlets and core types (`[string]`, `[datetime]`, `[regex]`, `[guid]`); .NET static calls (`[System.IO.*]::`, `[math]::`), `Add-Type`, COM objects, and reflection fail with "only core types" errors. `-f` formatting, property access, and core cmdlets work. In both confined modes, programs cannot open named pipes, so a command that captures another program's output through piped stdio (Node.js `child_process.spawn`/`exec` with the default `stdio: 'pipe'`) fails with EPERM, while `stdio: 'inherit'` and `stdio: 'ignore'` spawns work and PowerShell's own pipelines are unaffected. That EPERM is the documented boundary: do not retry the command another way — escalate the exact command once or restructure it to avoid capturing output.

## Parameters

- description: Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI). Examples: "ls" → "List files in current directory"; "git status" → "Show working tree status"; "Get-Process" → "List running processes".
- command: The PowerShell command to execute.
- timeoutMs (when background jobs are available and promoteOnTimeout is on, the default): Timeout in milliseconds. The executor applies its configured default and cap; on expiry the command moves to the background as a job instead of being killed.
- timeoutMs (otherwise): Timeout in milliseconds. The executor applies its configured default and cap, and kills the command on expiry.
- workdir: Working directory for this command. Defaults to the session workspace; a relative path is resolved against it.
- run_in_background (when background jobs are available: a job registry is mounted and enableRunInBackground is not false): Run in the background and return a job id immediately (collect with job_output, stop with job_kill). No timeout applies.
- sandbox_permissions (when the mounted executor confines with a sandbox mode; one of: workspace-write, danger-full-access): The narrowest wider sandbox mode for a one-shot retry of the exact command the sandbox just denied; the retry asks the user for approval.
- justification (when the mounted executor confines with a sandbox mode): Required with sandbox_permissions: one sentence for the user explaining why this exact command needs the wider access. Use the language of the user’s current request.
