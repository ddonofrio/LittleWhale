---
name: MCP server instructions
source: packages/mcp/mcp-client/src/server-context.ts:43, packages/mcp/mcp-client/src/connection.ts:370
kind: system-section
used: Registered as section `mcp:<server>` (order MCP_SERVERS, 3100) by the mcp-client plugin for each configured MCP server; carries the instructions the server returned on its last successful connection (empty when it returned none).
---

### MCP server: {{serverName}}

{{serverInstructions}}

## Replacement and retirement notice

Sent when the instructions change or the server is removed:

The earlier instructions supplied by MCP server {{JSON.stringify(serverName)}} no longer apply.

## Placeholders

{{serverName}}: the configured MCP server name.
{{serverInstructions}}: the `instructions` string the MCP server returned at initialization, with trailing whitespace trimmed (limited by `maxInstructionBytes`, default 32768 bytes). When the server sends none, the whole section is empty.
