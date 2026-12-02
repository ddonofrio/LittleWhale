---
name: MCP read resource tool
source: studio/backend/core/inference/tools.py:14925
kind: tool
used: Added per connected MCP server that lists readable resources and has no tool of its own named read_resource; named mcp__{{server}}__read_resource.
---

[{{display}}] Read a resource this MCP server provides (a file, document or data it exposes), by its URI. Resources:
- {{uri}} ({{name}}): {{summary}}
- ... and {{n}} more

## Parameters

- uri (required): The resource URI, exactly as listed.
