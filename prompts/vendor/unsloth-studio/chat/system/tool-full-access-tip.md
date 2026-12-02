---
name: Full access tip
source: studio/backend/routes/inference.py:6081
kind: system
used: Added to the tool nudge when Full access (bypass permissions) is on and at least one local code tool (python, terminal, edit_file) is enabled.
---

## One code tool

The {{tool}} tool runs where Unsloth Studio is running, with the code sandbox and the approval prompts disabled, so you can inspect and change whatever that process can reach. That is not necessarily the device the user is viewing this on, and it may be a remote host or a container that mounts only some of its host's paths. When asked what you can see or do, check with a tool call rather than assuming you are isolated from it, and report what the call actually returned rather than what a whole machine would hold.

## Several code tools

The {{tool_1}}, {{tool_2}} and {{tool_3}} tools run where Unsloth Studio is running, with the code sandbox and the approval prompts disabled, so you can inspect and change whatever that process can reach. That is not necessarily the device the user is viewing this on, and it may be a remote host or a container that mounts only some of its host's paths. When asked what you can see or do, check with a tool call rather than assuming you are isolated from it, and report what the call actually returned rather than what a whole machine would hold.

## Notes

Only the selected tools are named, in the order python, terminal, edit_file; all but the last are comma-separated and the last is joined with "and".
