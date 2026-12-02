---
name: team_task_update tool
source: packages/team/tool-agent-team/src/index.ts:201
kind: tool
used: Registered by the tool-agent-team plugin while the agent belongs to an agent team, so it can apply a compare-and-set transition to a shared task.
---

Compare-and-set a shared task action using the latest revision from team_task_get or team_task_list.

## Parameters

- task_id: Shared task id.
- expected_revision: Current task revision used as the CAS precondition.
- action (one of: claim, release, edit, set_dependencies, complete, reopen, reassign, delete): Task transition to apply.
- subject: Replacement title for edit.
- description: Replacement details for edit.
- blocked_by: Complete blocker list for set_dependencies.
- write_scopes: Replacement workspace-relative write scopes for edit. Omit to keep current scopes; [] clears them.
- owner: Agent name of the root or any continuable descendant for root-only reassign; omit to unassign.
