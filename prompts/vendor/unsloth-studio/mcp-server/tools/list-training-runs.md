---
name: list_training_runs
source: studio/backend/studio_mcp/tools/training.py:316
kind: tool
used: Listed to agents connected to Unsloth Studio's MCP server and to Unsloth Studio chat's built-in Unsloth Studio tools; the checkpoint wording depends on whether the caller has export_model.
---

## AGENT profile (external agents at /mcp)

Training runs, newest first, with each run's folder; with ``run_id``, that run's saved settings and loss curve too. ``include_checkpoints`` lists every checkpoint by the name export_model takes: "<run folder>" for the final weights or "<run folder>/checkpoint-N". ``limit`` is 1 to 200.

## CHAT profile (Unsloth Studio chat's built-in Unsloth Studio tools)

Training runs, newest first, with each run's folder; with ``run_id``, that run's saved settings and loss curve too. ``include_checkpoints`` lists every checkpoint by the name Unsloth Studio exports it under: "<run folder>" for the final weights or "<run folder>/checkpoint-N". ``limit`` is 1 to 200.

## Parameters

- run_id: [no description]
- include_checkpoints: [no description]
- limit: [no description]
- offset: [no description]
