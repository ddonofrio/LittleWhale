---
name: ask_user_question tool
source: packages/interaction/tool-ask-user/src/index.ts:39, packages/interaction/tool-ask-user/src/timed.ts:110, packages/interaction/tool-ask-user/src/timed.ts:28
kind: tool
used: Tool schema sent to the model when the tool-ask-user plugin is loaded; the config mode (legacy or timed) selects the variant.
---

## Legacy mode (default)

Ask the user a concise question when you need confirmation, a choice, or missing information before proceeding. An answer item with empty selected and no custom means the user skipped that question: continue without it, do not ask it again, and do not treat the skip as permission.

## Timed mode

Ask brief, direct, self-contained questions about missing information, preferences, or decisions. Use user-facing terms; assume no knowledge of background work or internal names. Use distinct stable question IDs. An answer item with empty selected and no custom means the user skipped that question: continue without it, do not ask it again, and do not treat the skip as permission. A pending result instead means no answer batch arrived before the timeout and the user can still answer.

## Parameters

- questions (legacy mode): Questions to ask the user before continuing.
- questions (timed mode): Questions to ask the user.
  - id: Stable id for this question; echoed in the answer.
  - question: The specific question to ask the user.
  - header: Optional short heading for the question, such as "Confirm" or "Choose Mode".
  - options: Optional choices to show the user. If you recommend one, put it first and append "(Recommended)" to that label.
    - label: Short user-facing option label.
    - description: One sentence explaining the tradeoff or impact.
  - multi_select: Whether the user may select more than one option. Defaults to false.
- timeout (timed mode): Wait seconds for the entire batch (default {{defaultTimeout}}); omit unless the user specifies a duration. Use -1 only when an answer is required before proceeding.

## Placeholders

{{defaultTimeout}}: the configured timeout in seconds (default 120).
