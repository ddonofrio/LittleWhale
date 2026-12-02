---
name: MCP tool description wrapper
source: studio/backend/core/inference/tools.py:15023
kind: tool
used: Every MCP server tool offered to the chat model gets its description prefixed with the server display name, plus its real name when the function name had to be aliased.
---

## Name valid as an OpenAI function name

[{{display}}] {{description}}

## Aliased name

[{{display}}] ({{raw_name}}) {{description}}
