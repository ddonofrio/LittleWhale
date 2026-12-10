# Kilo Code (vendored subset)

This folder holds the files LittleWhale takes from [Kilo Code](https://github.com/Kilo-Org/kilocode), copied unmodified from commit `7c44bcc13dec1b7e04470da33e66284eaa30c6f9` (2026-12-01), the commit the [tool descriptions](../../tools/vendor/kilo/VENDORED.md) and [prompts](../../prompts/vendor/kilo/VENDORED.md) were collected from. Paths match the upstream repository.

## License

Kilo Code is MIT-licensed ([`LICENSE`](LICENSE)), Copyright (c) 2026 Kilo Code and Copyright (c) 2025 opencode. Keep the license file with the code.

## What LittleWhale uses

The source of Kilo's agent runtime, as the reference for the behaviors [Little Whale Harness](../../engine/README.md) reproduces. Nothing here is built or run: Kilo's runtime targets Bun and the Effect library, so its behaviors are ported onto the engine's own hooks, and each ported file names the file it came from. [`engine/docs/provenance.md`](../../engine/docs/provenance.md) lists what was taken.

| Folder | Contents |
|---|---|
| [`packages/opencode/src`](packages/opencode/src) | The Kilo CLI runtime: the session loop, tools, permissions, compaction, agents, MCP, snapshots |
| [`packages/core/src`](packages/core/src) | Configuration schema, ripgrep, repository cache, the newer tool tree |
| [`packages/kilo-memory/src`](packages/kilo-memory/src) | Project memory |
| [`packages/kilo-indexing/src`](packages/kilo-indexing/src) | Codebase indexing behind `semantic_search` |
| [`packages/kilo-sandbox/src`](packages/kilo-sandbox/src) | The OS sandbox and network policy |
| [`packages/plugin/src`](packages/plugin/src) | Plugin and hook interfaces |
| [`packages/schema/src`](packages/schema/src) | Event and message schemas |

Images, WebAssembly binaries, and snapshot files were left out.

## Updating

Copy the same folders from a newer Kilo commit over these, update the commit above, and review the engine modules that name a changed file.
