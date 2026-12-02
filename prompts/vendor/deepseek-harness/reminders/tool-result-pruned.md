---
name: Pruned tool result marker
source: packages/compaction/compaction-tool-result-pruner/src/config.ts:7, packages/compaction/compaction-tool-result-pruner/src/index.ts:105
kind: context
used: Replaces the removed middle of an over-budget tool result when the tool-result pruner rewrites older results during compaction; the retained head and tail surround it.
---

{{head}}

[... tool result middle pruned ...]

{{tail}}

## Placeholders

{{head}}: the first configured `headChars` code points of the tool result.
{{tail}}: the last configured `tailChars` code points of the tool result.
