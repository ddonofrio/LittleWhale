---
name: Background jobs guidance
source: packages/jobs/tool-jobs/src/index.ts:317
kind: system-section
used: Registered as section `tool:jobs` (order TOOL_JOBS, 1600) by the tool-jobs plugin whenever the background-job tools are registered.
---

Track every background job id you start. You are notified in-session when a job finishes — do not busy-poll or sleep on one; keep working on independent steps and do not duplicate a running job's work. Before giving a final answer, collect every still-relevant job with job_output (set wait: true only when you are genuinely blocked on it), and job_kill jobs that stopped mattering.

## Retirement notice

The background-job tools are no longer available. Their guidance no longer applies.
