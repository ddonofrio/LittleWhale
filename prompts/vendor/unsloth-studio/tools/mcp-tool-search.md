---
name: MCP tool search
source: studio/backend/core/inference/tools.py:14245
kind: tool
used: Offered instead of the full MCP tool list when the enabled MCP tools would take more than 10% of the local model's context window.
---

## Listing fits

Find and load MCP tools. The connected MCP servers have the tools named below; one that is not in your tool list must be loaded with this tool before you call it. Search with keywords for the action (or the tool's exact name); the best matches are loaded and you can then call them with their full parameters. Tools:
{{server_display_name}}:
- {{tool_name}}: {{summary}}
- and {{n}} more

## No room for a listing

Find and load MCP tools. The connected MCP servers have the tools named below; one that is not in your tool list must be loaded with this tool before you call it. Search with keywords for the action (or the tool's exact name); the best matches are loaded and you can then call them with their full parameters. Tools:
{{n}} tools, found by searching.

## Parameters

- query (required): Keywords for the action, or exact tool names.
- limit: How many tools to load. Defaults to 5. (integer, 1 to 10)

## Notes

One group per connected server, one line per tool (summary = first sentence of the MCP tool description, up to 240 characters); lines stop at 200 names or the character budget, and "- and {{n}} more" appears only when a server's list is cut.
