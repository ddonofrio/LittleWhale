---
name: Continue after compaction
source: packages/opencode/src/session/compaction.ts:691
kind: system
used: Sent as a synthetic user message after an automatic compaction so the agent resumes work.
---

## After an overflow caused by large media attachments

The previous request exceeded the provider's size limit due to large media attachments. The conversation was compacted and media files were removed from context. If the user was asking about attached images or files, explain that the attachments were too large to process and suggest they try again with smaller or fewer files.

Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.

## Otherwise

Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.
