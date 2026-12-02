---
name: Skill slash command
source: packages/opencode/src/command/index.ts:62
kind: task
used: Sent as the user message when the user runs a skill as a slash command; the skill's SKILL.md content is followed by base-directory lines for skills that live on disk.
---

## Skill on disk

{{item.content}}

Base directory for this skill: {{dir}}
Relative paths in this skill (e.g., scripts/, references/) are relative to this base directory.

## Built-in skill

{{item.content}}
