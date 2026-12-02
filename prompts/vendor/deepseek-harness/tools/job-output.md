---
name: job_output tool
source: packages/jobs/tool-jobs/src/index.ts:434
kind: tool
used: Tool schema sent to the model when the tool-jobs plugin is loaded (background jobs enabled).
---

Read a background job: output since the previous read for stream jobs, or the result of a finished final-output job.

## Parameters

- job_id: Job id returned by the tool that started the background work.
- wait: Block until the job finishes or the timeout expires; a timed-out wait leaves the job running. Defaults to false.
- timeout_ms: Max wait in milliseconds with wait: true. Defaults to and is capped by configuration.
