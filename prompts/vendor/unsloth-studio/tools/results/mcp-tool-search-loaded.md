---
name: MCP tool search result
source: studio/backend/core/inference/tools.py:14801
kind: tool
used: Returned by mcp_tool_search when it loads matching MCP tools.
---

Loaded {{n}} MCP tool{{s}}. Call the one that fits directly, with the parameters in its schema:
- {{tool_name}}: {{summary}}
  schema: {{tool_schema_json}}

## No match

No MCP tool matched '{{query}}'. Try other keywords, or one of the tool names listed in the mcp_tool_search description.
