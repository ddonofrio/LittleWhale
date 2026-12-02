---
name: team_task_list tool
source: packages/team/tool-agent-team/src/index.ts:144
kind: tool
used: Registered by the tool-agent-team plugin while the agent belongs to an agent team, so it can list tasks on the shared Team task board.
---

List shared tasks, including readiness, owner, revision, blockers, and write-scope warnings.

## Parameters

- status (one of: pending, in_progress, completed): Optional exact status filter.
- owner: Optional owner agent name filter; cannot be combined with unowned.
- unowned: Filter tasks by whether they have no owner; cannot be combined with owner.
- ready: Optional readiness filter.
- cursor: Zero-based result offset. Defaults to 0.
- limit: Number of rows, 1 through 100. Defaults to 50.
