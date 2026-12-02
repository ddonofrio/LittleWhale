---
name: List MCP resources tool
source: packages/opencode/src/session/tools.ts:267
kind: tool
used: Sent as the description of the `list_mcp_resources` tool when a connected MCP server advertises resources and the session network is not restricted.
---

Lists resources provided by connected MCP servers. Resources provide context such as files, database schemas, or application-specific information.

## Parameters

- server: Optional MCP server name. When omitted, lists resources from every connected server.
