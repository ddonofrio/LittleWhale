---
name: run_recipe
source: studio/backend/studio_mcp/tools/jobs.py:89
kind: tool
used: Listed only to agents connected to Unsloth Studio's MCP server (AGENT profile); the chat profile withholds it because a recipe can send host credentials and files to an endpoint a prompt names.
---

Validate a Data Recipe, or run it. "validate" checks it and returns any errors; "preview" generates a few rows; "full" generates the whole dataset and saves it. A run returns a job id at once: follow it with get_job(kind="recipe"). Recipes that define a local (stdio) MCP server, or take a provider key from a server environment variable (api_key_env), can only be run from the Unsloth Studio UI.

## Parameters

- recipe (required): [no description]
- mode: [one of: "validate", "preview", "full"]
- rows: Rows to generate; default 5 for a preview, 1000 for a full run.
