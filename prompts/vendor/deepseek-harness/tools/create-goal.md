---
name: create_goal tool
source: packages/goal/tool-goal/src/index.ts:208, packages/goal/tool-goal/src/index.ts:51
kind: tool
used: Tool schema sent to the model when the tool-goal plugin is loaded.
---

Create a persisted goal that keeps this session working across automatic continuation rounds. Use it when the direct human request is a long-running objective, even if the user did not say "goal"; not for single-turn work.

## Parameters

- objective: The concrete completion objective inferred from the direct human request.
- max_goal_rounds: Optional positive safe-integer limit on automatic continuation rounds.
