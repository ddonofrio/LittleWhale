# mcp

## What it does

The tools an agent uses on the MCP servers the [mcp feature](../../features/mcp/README.md) starts for it:

- `list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource`: list a server's resources and URI templates, and read one, by the server's name;
- `mcp_tool_search`: find the server tools that fit an action, by words or exact names, and load them into the agent's tool list. It is how an agent reaches its MCP tools when their schemas would take too much of a small window, and the one tool that does what DeepSeek Harness's `mcp__<server>__load_tools` and Unsloth Studio's `mcp_tool_search` do.

The servers' own tools, `mcp__<server>__<tool>`, are not library tools: the feature offers them by prefix.

## How to use it

Name the tools in an agent's `tools`, beside the servers in its `mcpServers`. An agent whose MCP tools may be deferred is given `mcp_tool_search` by the feature even when it does not list it.

```js
agents: [{ id: "lead", mcpServers: ["store"], tools: ["list_mcp_resources", "read_mcp_resource", "mcp_tool_search"] }]
```

`mcp_tool_search { query, limit? }` loads the best `limit` matches (5 by default, at most 10; at least every exact name given), within half the model's window, and answers:

```
Loaded 1 MCP tool. They are in your tool list now: call the one that fits directly, with the parameters in its schema:
- mcp__store__delete_item: Delete an item from the store by its name.
```

Its description lists the tools, one group per server, each line the tool's name past its prefix and the first sentence of its description (80 characters), cut to the share of the window the feature gives (`- and 12 more`), at most 200 names. Other answers: `No MCP tool matched 'zeppelin'. Try other keywords, or one of the tool names listed in the mcp_tool_search description.`; `Error: mcp_tool_search needs a query naming the action you need.`; `Error: the matching MCP tools (…) are too large for this model's context window.`

Classes: `list_mcp_resources` `valid`, `failure` (a server the agent is not given), `live`; `list_mcp_resource_templates` `valid`, `live`; `read_mcp_resource` `valid`, `boundary` (a URI the server does not offer), `failure` (the server cannot read it), `live`; `mcp_tool_search` `valid`, `invalid-arguments` (an empty query), `failure` (no match), `limits` (matches too large for the window; the limit), `live`. The others do not apply: the resource tools have no limits of their own (the feature's time-out is its option's class), and nothing they name is outside the environment.

## How it works

[`family.mjs`](family.mjs) puts the tools an agent lists on its surface when the feature starts some server for it; otherwise each gets a note: `The tool read_mcp_resource is not offered to Lead: it is given no MCP server that this harness starts.` It mounts no row:

- the resource tools are DeepSeek Harness's `mcp-resources` service's, which its base profile mounts and which registers them in the scope of each agent preset where the feature starts a server;
- `mcp_tool_search` is registered by the feature's plugin, which knows the agent's servers, the window, and whether their tools are deferred. Its rules are [`search.mjs`](search.mjs): the summary, the listing and its fitting, the ranking, the pick, and the texts.

The ranking: a query whose every word is a tool's full or raw name gives those tools; otherwise exact names lead, then the tools whose names (split at `_`, `-`, `.`, and case, with the verbs create/add/new…, delete/remove…, update/edit… taken as one another) and whose descriptions and parameters hold the query's words, each ranked by BM25 and fused by reciprocal rank. Ids and numbers in a query are left out.

## What it took from which project

DeepSeek Harness (MIT): the three resource tools, unchanged, and loading a tool into one agent's scope. Unsloth Studio (AGPL-3.0, commit 2453070, `studio/backend/core/inference/tools.py`): `mcp_tool_search`'s description, parameters, listing and its fitting, summaries, limits (5, 10, 200, 80 characters, half the window), verb groups, the exact-name rule, the fusion of two rankings, and its texts.

## Limits

- Studio ranks with SQLite's full-text search and the Porter stemmer; the port uses its own BM25 and a light stemmer, so close calls may rank otherwise.
- The search result does not repeat each tool's schema, as Studio's does: the loaded tools are in the next request with theirs.
- The limit's range is said in the description, not in the schema: the runtime's tool schemas take no bounds, so a limit outside it is clamped.
- The resource tools read only what a server offers; resource subscriptions are not offered.
