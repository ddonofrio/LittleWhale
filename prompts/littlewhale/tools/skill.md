---
name: skill tool
source: tools/littlewhale/other/skill.json
kind: tool
used: Sent as the description of the `skill` tool, given to an agent that lists it while the harness's skills are on.
---

Load the full instructions for a skill. Call it before acting on a task that names or clearly matches a skill in the session skill catalog. A long skill comes a page at a time: the result ends with the call that reads the next page. Read another file of the skill's folder with `resource`, only when the instructions refer to it. This tool reads files; it does not execute scripts.

## Parameters

- name: The exact skill name from the available skills list.
- resource: Relative path of a file inside the skill's folder, never a chat attachment. Defaults to SKILL.md.
- offset: Character offset for the next page. Defaults to 0.
