---
name: List MCP resource templates tool
source: packages/opencode/src/session/tools.ts:354
kind: tool
used: Sent as the description of the `list_mcp_resource_templates` tool when a connected MCP server advertises resources and the session network is not restricted.
---

Lists resource templates provided by connected MCP servers. Resource templates are parameterized resources that can be read after filling in their URI template.

## Parameters

- server: Optional MCP server name. When omitted, lists resource templates from every connected server.
