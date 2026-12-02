---
name: MCP server instructions block
source: packages/opencode/src/session/system.ts:174
kind: system
used: Added to the system prompt when connected MCP servers publish instructions and at least one of their tools is allowed for the agent.
---

<mcp_instructions>
  <server name="{{item.name}}">
    {{each line of item.instructions, indented by four spaces}}
  </server>
</mcp_instructions>
