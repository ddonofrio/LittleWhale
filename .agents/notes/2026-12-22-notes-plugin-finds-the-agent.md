# The identical-result note found no agent's tools

[Say a result will not change only of a tool that reads](2026-12-22-no-false-note-for-a-tool-that-acts.md) made the note of [tool-result-notes](../../engine/features/tool-result-notes/README.md) depend on what the agent's tools declare, looked up by the agent's preset. The plugin asked the `agentPresets` service for that preset without naming the service among those it uses, so the lookup answered nothing, every tool counted as one that acts, and the note was never given, to tools that read included.

The first run of the suites on that change showed it: five end-to-end cases failed, four of the feature's own and one of `engine/e2e/interplay.e2e.mjs`. The plugin now names `agentPresets` among its services; those cases pass.
