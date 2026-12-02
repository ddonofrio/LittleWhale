---
name: ralph
source: packages/experimental/tool-ralph/src/index.ts:419, packages/experimental/tool-ralph/src/index.ts:180
kind: tool
used: Offered to the model when the tool-ralph plugin is loaded, to run a foreground fresh-agent Ralph loop.
---

Run a foreground fresh-agent Ralph loop toward one immutable objective. Use only when the direct human explicitly asks for Ralph or fresh-agent iteration. Each round opens a new child with no parent conversation or prior child session; the shared workspace is long-term memory, and only a bounded structured report crosses rounds. The call returns when a worker reports completion or a concrete blocker, or at the round limit. Ordinary long-running same-session work belongs to goal tools.

## Parameters

- objective: The immutable completion objective for every fresh Ralph round.
- maxRounds: Optional positive safe-integer round cap, bounded by the deployment ceiling.
