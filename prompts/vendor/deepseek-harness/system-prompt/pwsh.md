---
name: PowerShell tool guidance
source: packages/shell/tool-pwsh/src/index.ts:303
kind: system-section
used: Registered as section `tool:pwsh` (order TOOL_PWSH, 1010) by the tool-pwsh plugin whenever the pwsh tool is registered.
---

Non-zero exits are reported as `[exit code: N]` markers; investigate failures before moving on. On Windows a killed process settles as `[exit code: 1]` without a signal marker; treat a bare exit 1 after an interruption as a termination, not a command failure.

## Retirement notice

The pwsh tool is no longer available. Its guidance no longer applies.
