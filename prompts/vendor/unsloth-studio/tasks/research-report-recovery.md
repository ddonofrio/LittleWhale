---
name: Deep Research report recovery
source: studio/backend/core/research_runs.py:3255
kind: task
used: Appended to the report system prompt for one retry (thinking off) when the first report ran out of tokens or lacked the final-report boundary marker; the user message is the same as the report call.
---

{{report_system}}
The previous synthesis {{recovery_reason}}. Write the report directly without exposing analysis or reconstructing source URLs. Copy citation titles and URLs only from the supplied catalogs. Begin with the required final-report boundary on its own line.

## Notes

`{{report_system}}` is the wrapped report system prompt (research-report.md). `{{recovery_reason}}` is `exhausted its output budget` when the output hit the length limit, otherwise `did not return a safely identifiable final report`.
