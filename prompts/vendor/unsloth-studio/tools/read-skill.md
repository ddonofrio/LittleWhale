---
name: Read skill tool
source: studio/backend/core/inference/tools.py:14012
kind: tool
used: Offered whenever at least one Agent Skill is enabled.
---

Read instructions or a UTF-8 resource from an enabled Agent Skill. Start with SKILL.md, then read referenced resources only when needed. This tool reads files; it does not execute scripts.

## Parameters

- name (required): Enabled skill name from the system skill catalog.
- resource: Relative path of a file inside the skill's folder, never a chat attachment. Defaults to SKILL.md.
- offset: Character offset for the next page. Defaults to 0.
