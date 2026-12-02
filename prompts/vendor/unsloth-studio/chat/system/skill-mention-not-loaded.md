---
name: Skill not loaded note
source: studio/backend/core/inference/skill_mentions.py:252
kind: system
used: Appended to the system message when a mentioned @skill could not be loaded (approval refused, read error, or over the skill context budget).
---

## Approval refused

Skill @{{name}} not loaded: approval was denied, expired, or cancelled.

## Load failed

Skill @{{name}} not loaded: {{error}}

## Notes

`error` is the skill reader's message, e.g. "Complete SKILL.md exceeds this thread's skill context budget; shorten the skill or increase context." (studio/backend/core/inference/skill_mentions.py:270).
