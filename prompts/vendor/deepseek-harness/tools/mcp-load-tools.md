---
name: MCP on-demand tool loader (mcp__<server>__load_tools)
source: packages/mcp/mcp-client/src/tool-loading.ts:49
kind: tool
used: Tool schema sent to the model for each MCP server whose tools are offered on demand; the tool name is mcp__{{serverName}}__load_tools.
---

Add tools from MCP server {{serverName}} to your tool list. The system prompt lists them under "On-demand tools from MCP server {{serverName}}".

## Parameters

- tools: Tool names exactly as that list shows them.

## Placeholders

{{serverName}}: the configured MCP server name (its tool namespace).
