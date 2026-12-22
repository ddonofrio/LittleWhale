---
name: job_background tool
source: tools/littlewhale/shell/job-background.json
kind: tool
used: Sent as the description of the `job_background` tool, which the harness gives to an agent with a shell while Look in on long commands is on.
---

Send a running command to the background, to run other commands while it goes on. It runs until it ends or is stopped, also after your answer, such as a server or a long job.

## Parameters

- job_id: The id of the running command, as its result gives it.
