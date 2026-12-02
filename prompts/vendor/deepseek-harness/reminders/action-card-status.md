---
name: Action card status update
source: packages/interaction/action-cards/src/index.ts:37, packages/interaction/action-cards/src/index.ts:189
kind: context
used: Appended as a user-role notice before a model step when the user acted on action cards or their background work changed phase since the model last saw them.
---

Latest status of action cards from user actions and background work. These are status facts, not a request to start or retry work. Use these receipts instead of the earlier proposal when describing progress. {{statusGuidance}} Continue with the user’s current request.
{{updatesJson}}

## Placeholders

{{statusGuidance}}: optional status guidance sentences declared by the action-card kinds involved (none in the default kinds); omitted when empty.
{{updatesJson}}: JSON array of updates, each with `action`, card `title`, `phase`, and optional `data`.
