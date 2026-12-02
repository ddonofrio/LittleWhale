---
name: Late answer to a pending user question
source: packages/interaction/user-questions/src/index.ts:212, packages/interaction/tool-ask-user/src/timed.ts:43
kind: context
used: Steered into the agent as a user-role message when the user answers a timed `ask_user_question` call after it already returned a pending result; the pending result's message tells the model to expect it.
---

{"kind":"answer_to_pending_question","tool":"ask_user_question","callId":{{callId}},"questions":{{questions}},"answers":{{answers}}}

## Pending result message (returned by the timed ask when no answer arrives in time)

No answer batch arrived before the timeout. This is pending, not a skipped answer. Continue useful independent work. The user can still answer; their reply will be a user message identified as answer_to_pending_question with this callId and the original questions. Do not treat this as permission.

## Placeholders

{{callId}}: the JSON string id of the original tool call.
{{questions}}: the JSON array of the questions originally asked.
{{answers}}: the JSON array of answer items (`id`, `selected`, optional `custom`).
