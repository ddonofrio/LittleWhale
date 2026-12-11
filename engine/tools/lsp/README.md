# lsp

## What it does

Asks a language server about code: `lsp` goes to a symbol's definition or implementation, finds its references, or reads its hover text, at a one-based line and column.

## How to use it

```js
agents: [{ id: "coder", tools: ["read", "lsp"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `lsp` | `operation` (`goToDefinition`, `findReferences`, `goToImplementation`, `hover`), `file_path`, `line`, `character` | `valid`, `operations`, `invalid-arguments`, `failure`, `boundary`, `unavailable`, `live` |

The tool needs one of the language servers the family knows on the PATH: `typescript-language-server` (TypeScript and JavaScript), `pyright-langserver` (Python), `gopls` (Go), `rust-analyzer` (Rust), or `clangd` (C and C++). Without any, it is not offered and the node's notes say why.

## How it works

`compile` mounts, in the agent's preset, a group (`lw-lsp`, isolating `lsp`) with DeepSeek Harness's `dsh-lsp` registry, `dsh-lsp-stdio` configured with the known servers found on the PATH (`foundServers`, through compile's `binaries`), and `dsh-tool-lsp`. The three are named by their file URLs (`dshPluginURL`): their bare package names do not resolve from a preset's rows. A server starts at the first question about a file of its language.

The tests use `e2e/word-server.mjs`, a small server that speaks the real protocol and answers by words, put on the PATH as `typescript-language-server`.

## What it took from which project

The registry, provider, and tool are DeepSeek Harness's (MIT). The table of servers is LittleWhale's.

## Limits

- Only the five servers of the table are known; there is no option to add one yet.
- The real servers are not tested here, only the word server.
