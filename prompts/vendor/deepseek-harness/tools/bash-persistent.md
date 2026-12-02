---
name: bash tool (persistent shell variant)
source: packages/shell/tool-bash-persistent/src/index.ts:417, packages/shell/tool-bash-persistent/src/index.ts:30
kind: tool
used: Registered as `bash` by the tool-bash-persistent plugin (in place of tool-bash) so the model runs commands in a per-agent persistent bash shell; deployments may replace the description through config.
---

Run commands in a persistent bash shell. State, including the current directory and exported environment variables, persists across calls for this agent.

## Parameters

- command: The bash command to run. Relative path is preferred in the command.
