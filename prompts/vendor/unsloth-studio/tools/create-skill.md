---
name: Create skill tool
source: studio/backend/core/inference/tools.py:14045
kind: tool
used: Offered alongside read_skill when the bundled skill-creator skill is enabled.
---

Create a new Agent Skill in ~/.agents/skills. Use the skill-creator instructions first. Existing skills are never overwritten.

## Parameters

- name (required): Lowercase skill name using letters, numbers, and single hyphens.
- description (required): When the skill should be used, in 1-1024 characters.
- instructions (required): Complete Markdown instructions for the skill body.
