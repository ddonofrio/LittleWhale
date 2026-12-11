---
name: mcp_tool_search tool
source: engine/tools/mcp/search.mjs
kind: tool
used: Sent as the description of the `mcp_tool_search` tool, offered to an agent given MCP servers whose tools are loaded on demand or would take more than a share of its model's window. The listing is built once per run, from the tools the servers list when they start, and fitted to that share.
---

Find and load MCP tools. The connected MCP servers have the tools named below; one that is not in your tool list must be loaded with this tool before you call it. Search with keywords for the action (or the tool's exact name); the best matches are loaded and you can then call them with their full parameters. Tools:
{{listing: for each server, a line "<server title>:", then a line "- <tool name>: <summary>" for each of its tools, ending with "- and <n> more" when the listing is cut short}}

## No room for a listing

Find and load MCP tools. The connected MCP servers have the tools named below; one that is not in your tool list must be loaded with this tool before you call it. Search with keywords for the action (or the tool's exact name); the best matches are loaded and you can then call them with their full parameters. Tools:
{{n}} tools, found by searching.

## Parameters

- query (required): Keywords for the action, or exact tool names.
- limit: How many tools to load, from 1 to 10. Defaults to 5.

## Results

Loaded {{n}} MCP tool{{s}}. They are in your tool list now: call the one that fits directly, with the parameters in its schema:
- {{tool_name}}: {{summary}}

No MCP tool matched '{{query}}'. Try other keywords, or one of the tool names listed in the mcp_tool_search description.
