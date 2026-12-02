---
name: Compaction request
source: packages/core/src/session/compaction.ts:160
kind: task
used: User message sent to the compaction agent (packages/opencode/src/session/compaction.ts:452), with the serialized conversation inlined, whenever Kilo compacts a session manually or automatically.
---

## First compaction (no prior summary)

Here is the conversation so far:

<conversation>
{{input.context.join("\n\n")}}
</conversation>

Create a new anchored summary from the conversation history in the <conversation> tags above so another coding agent can continue the work.

{{SUMMARY_TEMPLATE}}

## Later compaction (a prior summary exists)

Here is the conversation so far:

<conversation>
{{input.context.join("\n\n")}}
</conversation>

Here is the summary of the conversation before the <conversation> above:

<prior-summary>
{{input.previousSummary}}
</prior-summary>

The <prior-summary> summarizes everything that happened before the <conversation>. Construct a new summary that combines both. The <prior-summary> is discarded after this: anything you do not carry into the new summary is lost.

When combining:
- Carry forward objectives, constraints, user directives, decisions, and parallel workstreams from the <prior-summary> even when the <conversation> does not mention them. Drop only what is finished and no longer needed.
- The <conversation> is more recent than the <prior-summary>. Where they conflict, the conversation wins: state the corrected fact and drop the old claim.
- Add new progress, decisions, constraints, and context from the conversation.
- Move completed work from "Active" to "Completed".
- If a blocker has been resolved, update the summary to reflect that while keeping any details still needed to continue the work.
- Update "Objective" and "Next Move" to reflect the current work state.

{{SUMMARY_TEMPLATE}}

## SUMMARY_TEMPLATE (compaction.ts:16)

Output exactly the Markdown structure shown inside <template> and keep the section order unchanged. Do not include the <template> tags in your response.
<template>
## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Important Details
- [constraints/preferences, decisions and why, important facts/assumptions, exact context needed to continue, or "(none)"]

## Work State
### Completed
- [finished work, verified facts, or changes made; otherwise "(none)"]

### Active
- [current work, partial changes, or investigation state; otherwise "(none)"]

### Blocked
- [blockers, failing commands, or unknowns; otherwise "(none)"]

## Next Move
1. [immediate concrete action, or "(none)"]
2. [next action if known, or "(none)"]

## Relevant Files
- [file or directory path: why it matters, or "(none)"]
</template>

Rules:
- Keep every section, even when empty.
- Use terse bullets, not prose paragraphs.
- Preserve exact file paths, symbols, commands, error strings, URLs, and identifiers when known.
- Do not mention the summary process or that context was compacted.

## When a plugin replaces the compaction prompt (packages/opencode/src/session/compaction.ts:453)

{{compacting.prompt}}

The following is the conversation history:

{{context}}

## When the request exceeded the provider's payload limit (packages/opencode/src/kilocode/session/compaction-payload-recovery.ts:21)

Prepended to the rebuilt request after older tool outputs and media are stripped:

The previous compaction request exceeded the provider's 4MB payload limit.

Older tool outputs and media attachments were removed from this compaction request.

{{text}}
