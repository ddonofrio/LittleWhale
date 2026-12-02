---
name: MCP resource servers
source: packages/mcp/mcp-resources/src/index.ts:62
kind: system-section
used: Registered as section `mcp-resource-servers` (order MCP_SERVERS, 3100) by the mcp-resources service; renders while at least one connected MCP server exposes resources in the agent's scope.
---

## MCP resource servers

Use list_mcp_resources, list_mcp_resource_templates, or read_mcp_resource with one of these names as the server argument: {{JSON.stringify(serverNames)}}.

## When no resource server is registered

The section renders empty text.

## Retirement notice

The instructions for mcp-resource-servers no longer apply.

## Placeholders

{{JSON.stringify(serverNames)}}: JSON array of the sorted names of the MCP servers that provide resources in this scope, e.g. `["docs","github"]`.
