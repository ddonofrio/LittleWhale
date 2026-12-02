---
name: MCP on-demand tool catalog
source: packages/mcp/mcp-client/src/tool-loading.ts:106, packages/mcp/mcp-client/src/server-context.ts:53
kind: system-section
used: Registered as section `mcp:<server>:tools` (order MCP_SERVERS, 3100) by the mcp-client plugin for an MCP server configured to load tools on demand; renders while the server offers tools and its loader tool is visible to the agent.
---

### On-demand tools from MCP server {{serverName}}

These tools are not in your tool list. Before calling one, load it with {{loaderToolName}}.

{{toolList}}

## When nothing can be loaded

The section renders empty text.

## Placeholders

{{serverName}}: the configured MCP server name.
{{loaderToolName}}: the name of this server's tool-loading tool.
{{toolList}}: one line per offered tool in name order, `- <name>: <first description line, whitespace collapsed, truncated with ...>` or `- <name>` when the description is empty.
