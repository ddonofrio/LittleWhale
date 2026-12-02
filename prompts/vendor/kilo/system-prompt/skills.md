---
name: Available skills block
source: packages/opencode/src/session/system.ts:158
kind: system
used: Added to the system prompt when the agent may use the skill tool, followed by the verbose skill list that Skill.fmt builds from the available skills.
---

Skills provide specialized instructions and workflows for specific tasks.
Use the skill tool to load a skill when a task matches its description.
{{Skill.fmt(list, { verbose: true })}}
