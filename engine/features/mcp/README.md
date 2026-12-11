# mcp

## What it does

Starts the MCP servers a definition declares for the agents that name them, and offers each agent its servers' tools as `mcp__<server>__<tool>`, its servers' resources through the [mcp tool family](../../tools/mcp/README.md), and its servers' instructions in its system prompt. A small window is not filled with schemas: past a share of it, the tools are found and loaded with `mcp_tool_search`. MCP calls pass the permission rules and the approval flow like any tool, and the feature asks before the ones its option names. Results are shaped for a small model: a server that stopped answering, a call past its time-out, structured content, an image, a binary resource, and a resource the server does not offer each read as a sentence the model can act on.

## How to use it

Declare the servers in the definition and name them in each agent ([definition](../../definition/README.md#the-rules)); give their secrets to `engine.open` under `mcp:<name>` ([api.md](../../docs/api.md#mcp-servers)):

```js
{
  mcpServers: [
    { name: "store", title: "Fruit store", transport: "stdio", command: "node", args: ["server.mjs"], cwd: "tools" },
    { name: "github", transport: "http", url: "https://api.example.com/mcp" },
  ],
  agents: [{ id: "lead", mcpServers: ["store", "github"], tools: ["read_mcp_resource"], … }],
  options: { mcp: { mcpToolLoading: "auto-search", mcpApproval: "risky-verbs" } },
}
```

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `mcpToolLoading` | select | `eager`: every tool in every request; `on-demand`: only `mcp_tool_search`, and the tools it finds join the agent's list; `auto-search`: eager while the schemas fit `mcpSearchSharePercent` of the window, on demand past it | auto-search | eager | eager | auto-search |
| `mcpSearchSharePercent` (advanced) | slider 1–100 | The share of the model's window MCP schemas may take under `auto-search`. A model whose window is not known gets every tool | 5 | 10 | 10 | 10 |
| `mcpApproval` | select | `never`; `always`; `risky-verbs`: a tool whose name is not one that only reads asks | risky-verbs | never | always | risky-verbs |
| `mcpCallTimeoutSeconds` | number 1–3600, or none | One call or resource request | 120 | 60 | none | 300 |
| `mcpStdio` | toggle | Whether local (stdio) servers start | on | on | on | off |
| `mcpImageResults` (advanced) | toggle | Whether an MCP tool's images reach a model that reads images | on | on | on | on |

Behaviors: `namespaced-names`, `agent-servers`, `search-loads`, `listing-stable`, `under-threshold`, `is-error`, `unreachable`, `start-failure`, `structured-content`, `list-changed`, `unlisted-resource`, `binary-resource`, `server-instructions`, `secrets-over-bridge`, `process-environment`, `ptc-programs`.

What the model reads ([`rules.mjs`](rules.mjs)):

- a tool's description, led by its server's title: `[Fruit store] List the items in the store.`;
- a server that stopped answering: `Error: MCP tool 'mcp__store__list_items' did not run: the MCP server is not reachable (nothing answered the connection). It is probably not running. Tell the user to start it; waiting or calling it again will not help until it runs.`;
- a call past the time-out: `Error: MCP tool 'mcp__store__slow' timed out after 120s`;
- a result the server marks `isError`: `Error: ` and its text;
- structured content that does not repeat the text, after it as JSON;
- an image, with `mcpImageResults` off: `[image omitted: this harness does not pass images from MCP tools to the model]` (for a model that does not read images, DeepSeek Harness's own `[image unavailable: …]`);
- a binary resource: `[binary image/png, not shown]`;
- a resource neither listed nor matched by a template: `read_mcp_resource was refused: the MCP server store lists no resource <uri>, and none of its templates matches it. …`;
- the user asked about a call: `mcp__store__delete_item calls the MCP server store, and its name does not say it only reads.` (`always`: `… calls the MCP server store.`).

The user is told `The MCP server down could not be reached, so its tools are not offered: <reason>` at the node's first model request, and, in a note, `The MCP server store is not started: it is a local command, and this harness does not start local MCP servers (mcpStdio is off).`

## How it works

- [`feature.mjs`](feature.mjs) mounts [`plugin.mjs`](plugin.mjs) in the preset of each agent given a server that starts, sets the agent's tool executor's `dynamic` entries (one prefix `mcp__<server>__` and label `[<title>] ` per server; [runtime/surface.mjs](../../runtime/surface.mjs) `withDynamic`), and adds `mcp_tool_search` to an agent whose tools may be deferred and that does not list it.
- The plugin asks the host for each server's secrets (`littlewhale.hostRequest("mcp-secrets")`), then mounts one instance of DeepSeek Harness's `dsh-mcp-client` per server in the preset's scope (eager loading, `failOnStartupError`, a 30-second start), so its tools, resource provider, and instructions section reach only this preset's agents. A local server is started as `/usr/bin/env -u … /bin/bash -c <limits> littlewhale-mcp <command> <args>`: the variables the agent's processes would not get are unset, the process-environment feature's variables and the server's secrets are its environment (never its arguments), and its limits prelude runs first ([`localLaunch`](rules.mjs)). Without that feature, the server gets DeepSeek Harness's scrubbed environment and its secrets.
- When the servers have settled it registers `mcp_tool_search` ([tools/mcp/search.mjs](../../tools/mcp/search.mjs)) with a description built once, from the tools listed then, and fitted to the share of the window: the listing stays the same for the whole run. Under `on-demand`, or `auto-search` past the share, the tool carries `DEFERS` with the servers' prefixes, and the surface then offers their tools only as copies marked `LOADED`; a search registers such copies in the calling agent's own scope (DeepSeek Harness's way of loading MCP tools for one agent), replaces them when a server lists its tools again, and drops them with the agent.
- `tools/pre-execute`: a `read_mcp_resource` of one of its servers is refused unless the server lists the URI or a template matches it; an MCP call the option names asks, after the other rules have had their say, described to the approval-flow feature under its own tool name.
- `tools/post-execute`: the failure texts, the structured content, images off, and a resource result re-rendered with binaries described.
- With no resource tool, the agent's system prompt does not list the resource servers (the `mcp-resource-servers` section is blanked in the preset's scope).
- A remote server is reached from the runtime directly: the network-egress feature's proxy confines the processes shell tools start, not the runtime, so `shellNetwork` does not apply to it. The definition names the address, and the agent cannot change it.

The end-to-end tests run [`e2e/fixture-server.mjs`](e2e/fixture-server.mjs), a small MCP server on the SDK DeepSeek Harness's client uses (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`, `zod`, imported with [runtime/dsh.mjs](../../runtime/dsh.mjs) `importDshDependency`), over stdio or HTTP.

## What it took from which project

DeepSeek Harness (MIT): the MCP client, its transports, reconnection, naming (`mcp__<server>__<tool>`, with a hash when the name is not a valid function name), result projection, image admission, server instructions, the resource tools, and loading a tool into one agent's scope. Unsloth Studio (AGPL-3.0, commit 2453070, `tools.py`, `mcp_client.py`): the `[title]` lead of a description, deferring past a share of the window with `mcp_tool_search` and its listing (ported in the family), the texts of a server that does not answer and of a time-out, structured content after the text, `[binary …, not shown]`, reading only listed resources, local servers off in its preset, and asking by the verbs of a tool's name (the risk-classifier feature's port). Kilo Code (MIT): asking before every MCP call (its preset), and no time-out of its own.

## Limits

- A tool's name is DeepSeek Harness's: an invalid one is normalized with a 12-character hash, and its description does not repeat the server's own name for it (Unsloth Studio leads it with `(<name>)`).
- The decision to defer, and the listing, are made once, when the servers have started; a server that adds many tools later does not change them. A tool added later is found by a search but not listed.
- Loaded tools are kept in the runtime's memory: a resumed session starts with none loaded.
- A server that cannot be reached when the node opens is not tried again until the node opens again; one that drops later is reconnected by DeepSeek Harness's client.
- A local server runs outside the OS sandbox, as in all three projects; `mcpStdio` is the guard. On Windows it gets DeepSeek Harness's scrubbed environment and no limits.
- OAuth, MCP prompts as commands, Kilo Code's `server_tool` names, and Unsloth Studio's tools listed ahead of a search for a user's message are not offered. Code mode is tool-presentation's programs, which reach MCP tools like any other.
