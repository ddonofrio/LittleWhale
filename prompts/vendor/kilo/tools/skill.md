---
name: Skill tool
source: packages/opencode/src/tool/skill.txt
kind: tool
used: Sent as the description of the `skill` tool when the agent may load skills; the skill list itself is in the system prompt.
---

Load a specialized skill when the task at hand matches one of the skills listed in the system prompt.

Use this tool to inject the skill's instructions and resources into current conversation. The output may contain detailed workflow guidance as well as references to scripts, files, etc in the same directory as the skill.

The skill name must match one of the skills listed in your system prompt.

## Parameters

- name: The name of the skill from available_skills
