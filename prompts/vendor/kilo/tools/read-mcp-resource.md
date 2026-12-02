---
name: Read MCP resource tool
source: packages/opencode/src/session/tools.ts:442
kind: tool
used: Sent as the description of the `read_mcp_resource` tool when a connected MCP server advertises resources and the session network is not restricted.
---

Read a specific resource from an MCP server using the server name and resource URI. The URI is an MCP identifier and does not need to be a file URL.

## Parameters

- server: MCP server name exactly as returned by list_mcp_resources.
- uri: Resource URI to read. Use the exact URI string returned by list_mcp_resources.
