---
name: Background job completion notice
source: packages/jobs/tool-jobs/src/index.ts:386, packages/jobs/tool-jobs/src/index.ts:154, packages/jobs/tool-jobs/src/index.ts:161, packages/jobs/tool-jobs/src/render.ts:56
kind: context
used: Injected into the owning agent (or wakes an idle agent) when a background job it started settles and its result was not already collected by a wait.
---

## Output fits inline

background job {{job.id}} ({{job.kind}}: {{label}}) finished {{statusLine}}. Output:
{{output}}

## Output fits inline but is empty

background job {{job.id}} ({{job.kind}}: {{label}}) finished {{statusLine}}. No new output.

## Output left for job_output

background job {{job.id}} ({{job.kind}}: {{label}}) finished {{statusLine}}. Read its output with job_output.

## Output left for job_output, notice over the job's byte cap

background job {{job.id}}{{truncatedDetail}}
[notice truncated]
Done; job_output.

## Notice cap too small for the detail

background job {{job.id}}
Done; job_output.

## Notice cap too small for the job id

background job ended; use job_list for id.

## Placeholders

{{label}}: the first non-empty line of the job label, bounded like a notice summary (`…` marks a cut multi-line label).
{{statusLine}}: `[status: {{status}}]` or `[status: {{status}}, {{detail}}]`.
{{output}}: the job's output since the model last read it, without a trailing newline.
{{truncatedDetail}}: the head of ` ({{job.kind}}: {{label}}) finished {{statusLine}}` that fits the cap.
