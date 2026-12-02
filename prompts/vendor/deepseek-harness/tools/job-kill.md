---
name: job_kill tool
source: packages/jobs/tool-jobs/src/index.ts:572
kind: tool
used: Tool schema sent to the model when the tool-jobs plugin is loaded (background jobs enabled).
---

Request cancellation of a running background job.

## Parameters

- job_id: Job id returned by the tool that started the background work.
- reason: Optional short reason, recorded in the log and forwarded to the job.
