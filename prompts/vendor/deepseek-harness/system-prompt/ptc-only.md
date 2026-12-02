---
name: PTC only-run_code notice
source: packages/core/tool-executor-ptc/src/index.ts:14, packages/core/tools/src/index.ts:334
kind: system-section
used: Registered as section `tools:ptc-only` (order PTC_ONLY, 800) through `ctx.tools.setExecutor()` when the PTC (programmatic tool calling) executor is selected for the scope; renders only while that executor is the active one.
---

`run_code` is the only tool you can call directly — a tool call naming any other tool fails. Reach every tool the SDK declares below from inside the program.
