---
name: Background subagent settlement notice
source: packages/subagent/subagent/src/continuation-messages.ts:141, packages/subagent/subagent/src/continuation-messages.ts:106
kind: agent
used: Delivered to the parent agent as a user-role notice when a background (parent-delivered) subagent's turn ends; each part below is a separate text block.
---

{{settlementSummary}}
{{closing}}
Structured result: {{JSON.stringify(terminal.structured)}}
{{terminal.diagnostic}}

## Settlement summary: completed, continuable child

Background subagent {{childName}} finished and will do no further work unless you send it more.

## Settlement summary: completed, non-continuable child

Background subagent {{childName}} finished. It cannot receive follow-up messages.

## Settlement summary: aborted

Background subagent {{childName}} was stopped before it finished.

## Settlement summary: max-tokens

Background subagent {{childName}} ran out of room before it finished.

## Settlement summary: refusal

Background subagent {{childName}} declined the task.

## Settlement summary: error

Background subagent {{childName}} failed before it finished.

## Settlement summary: any other stop reason

Background subagent {{childName}} ended abnormally ({{String(stopReason)}}) before it finished.

## Closing: the child's last action was a message to its parent

It sent you a message just before finishing, so its closing message is omitted.

## Closing: the child left no text

It left no closing message.

## Closing: the child left closing text

Its closing message:
{{closingText}}

## Placeholders

{{settlementSummary}}: one of the settlement summary lines above.
{{closing}}: one of the closing variants above.
{{childName}}: the model-facing name the parent knows the child by.
{{closingText}}: the child's final non-empty text blocks.
{{JSON.stringify(terminal.structured)}}: the child's structured output; the "Structured result" block is sent only when the child produced one.
{{terminal.diagnostic}}: a failure diagnostic, sent only when the child recorded one.
