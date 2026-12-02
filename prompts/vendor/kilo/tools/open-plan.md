---
name: Open plan tool
source: packages/opencode/src/kilocode/tool/open-plan.ts:23
kind: tool
used: Sent as the description of the `open_plan` tool in the VS Code client, so the plan agent can show the saved plan before calling `plan_exit`.
---

Open the saved plan in the client document viewer so the user can review it. Call this after finalizing the plan and before plan_exit.

## Parameters

- path: Optional workspace-local path to the plan file. Omit this to open the current plan.
