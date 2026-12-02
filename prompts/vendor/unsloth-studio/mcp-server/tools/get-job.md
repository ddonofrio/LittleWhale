---
name: get_job
source: studio/backend/studio_mcp/tools/jobs.py:55
kind: tool
used: Listed to agents connected to Unsloth Studio's MCP server and to Unsloth Studio chat's built-in Unsloth Studio tools; mentions of tools the caller lacks are dropped.
---

## AGENT profile (external agents at /mcp)

The state of a long-running job.
Follow every long job with ``wait_s`` instead of polling: the call checks every 2 s, reports progress, and returns once the job finishes, its status changes (for an export or a training run, also its phase), or ``wait_s`` runs out; a running job then gives ``poll_after_s``.
kind "video": with ``id``, its status and progress, and once completed a thumbnail plus the video's URL; without ``id``, recent video jobs.
kind "recipe": a data recipe job's status and progress (without ``id``, the current one), and with ``rows`` that many generated rows from ``offset``.
Unsloth Studio runs one recipe at a time; a recipe job id is not tied to an account.
kind "export": an export_model job by its id (without ``id``, this key's export jobs), with its output named relative to Unsloth Studio's exports folder.
kind "training" or "diffusion_training": the current run started by start_training (``id`` is its job id), and once completed its run folder and checkpoint names; ``loss_history`` names the list_training_runs call with the full loss curve.
kind "load": a load_model call that returned ``status`` "loading", by its ``job_id``; once completed, ``load`` is the load's result with what it unloaded.
kind "download": a download_model download by the id it returned.

## CHAT profile (Unsloth Studio chat's built-in Unsloth Studio tools)

The state of a long-running job.
Follow every long job with ``wait_s`` instead of polling: the call checks every 2 s, reports progress, and returns once the job finishes, its status changes (for an export or a training run, also its phase), or ``wait_s`` runs out; a running job then gives ``poll_after_s``.
kind "video": with ``id``, its status and progress, and once completed a thumbnail plus the video's URL; without ``id``, recent video jobs.
kind "recipe": a data recipe job's status and progress (without ``id``, the current one), and with ``rows`` that many generated rows from ``offset``.
Unsloth Studio runs one recipe at a time; a recipe job id is not tied to an account.
kind "export": an export job by its id (without ``id``, this key's export jobs), with its output named relative to Unsloth Studio's exports folder.
kind "training" or "diffusion_training": the current run (``id`` is its job id), and once completed its run folder and checkpoint names; ``loss_history`` names the list_training_runs call with the full loss curve.
kind "load": a load_model call that returned ``status`` "loading", by its ``job_id``; once completed, ``load`` is the load's result with what it unloaded.
kind "download": a download_model download by the id it returned.

## Parameters

- kind (required): [one of: "video", "recipe", "export", "training", "diffusion_training", "load", "download"]
- id: [no description]
- wait_s: Seconds to wait for the job to finish or move on, 0 to 240. 50 stays under Codex's 60 s default tool timeout; above that, raise the client's timeout.
- rows: [no description]
- offset: [no description]
- return_media: For a completed video: "inline" (default) its thumbnail; "preview" its first frame at preview_px; "link" no picture. The MP4 itself is always a link.
- preview_px: Long side of a video preview in pixels; default 1024.
