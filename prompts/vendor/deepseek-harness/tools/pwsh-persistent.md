---
name: pwsh tool (persistent shell variant)
source: packages/shell/tool-pwsh-persistent/src/index.ts:427, packages/shell/tool-pwsh-persistent/src/index.ts:28
kind: tool
used: Registered as `pwsh` by the tool-pwsh-persistent plugin (in place of tool-pwsh) so the model runs commands in a per-agent persistent PowerShell shell; deployments may replace the description through config.
---

Run commands in a persistent PowerShell shell. State, including the current directory and exported environment variables, persists across calls for this agent.

## Parameters

- command: The PowerShell command to run. Relative path is preferred in the command.
