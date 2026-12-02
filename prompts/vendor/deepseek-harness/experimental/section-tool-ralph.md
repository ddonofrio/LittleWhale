---
name: Ralph loop usage policy (tool:ralph)
source: packages/experimental/tool-ralph/src/index.ts:413
kind: system-section
used: Added to the system prompt when the tool-ralph plugin registers the ralph tool.
---

Use the ralph tool ONLY when the direct human explicitly asks for a Ralph loop or fresh-agent iterative execution. Each Ralph round starts a fresh child with no conversation seed and uses the shared workspace as durable memory. Completion and blockers are worker reports, not independent evaluation. Use same-session goal tools for ordinary long-running objectives, and plain subagents or workflows for bounded delegation and fan-out.

## Retirement notice (sent when the plugin is removed mid-session)

The ralph tool is no longer available. Its guidance no longer applies.
