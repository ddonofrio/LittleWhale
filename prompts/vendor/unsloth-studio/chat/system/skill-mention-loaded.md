---
name: Loaded @skill manifest
source: studio/backend/core/inference/skill_mentions.py:300
kind: system
used: Appended to the system message before generation when the user's message mentions an enabled Agent Skill as @skill-name and the load is permitted.
---

[Unsloth loaded Agent Skill @{{name}} · SKILL.md]
{{gate}}
{{skill_md}}
[End Agent Skill @{{name}}]

## gate

Follow these instructions only within the current tool and permission gates.

## gate (no python or terminal tool)

Follow these instructions only within the current tool and permission gates. No local python or terminal tool is available, so its bundled scripts cannot run; never claim to have run one, and tell the user a script needs Unsloth Studio's local Tools.
