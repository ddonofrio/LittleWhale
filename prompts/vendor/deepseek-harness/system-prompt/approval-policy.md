---
name: Approval policy
source: packages/interaction/user-approval/src/index.ts:75, packages/interaction/user-approval/src/index.ts:191
kind: context
used: Registered as runtime context `approval:policy` (order APPROVAL_POLICY, 115) by the user-approval service; states the Session's effective approval policy in the runtime-context snapshot.
---

## Policy ask (default)

Approval prompts are enabled in this session: operations that require approval may ask through the configured answerers; without an available answerer, the request fails closed.

## Policy never

Approval prompts are disabled in this session: actions that require approval are rejected automatically — do not request sandbox escalation (do not set `sandbox_permissions`).

## Without an agent

The context renders empty text.
