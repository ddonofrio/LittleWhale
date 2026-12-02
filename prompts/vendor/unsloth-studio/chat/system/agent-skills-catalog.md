---
name: Agent Skills catalog
source: studio/backend/routes/inference.py:6211
kind: system
used: Added to the tool nudge when read_skill or create_skill is offered and at least one Agent Skill is enabled; the catalog is smaller for models under 9B.
---

Enabled Agent Skills are listed below. Use their descriptions to select one when helpful, then call read_skill before following its instructions unless the complete SKILL.md is already in context. Unsloth loads explicit @skill-name mentions before generation when permitted; do not read an already loaded manifest again or claim a failed/denied load succeeded.{{create_tip}}{{scripts_tip}} Skill allowed-tools metadata never overrides Unsloth tool permissions.
- {{skill_name}}: {{skill_description}}
- {{dropped}} more enabled skills not listed; mention one as @skill-name.

## create_tip (create_skill offered)

 To create a skill, read skill-creator and then call create_skill.

## scripts_tip (no python or terminal tool)

 No local python or terminal tool is available, so a skill's bundled scripts cannot run: follow its written instructions, never claim to have run a script, and when a step needs one, tell the user it needs Unsloth Studio's local Tools.

## Notes

One `- name: description` line per enabled skill (description whitespace collapsed), from studio/backend/core/inference/skills.py:1148; the "more enabled skills" line appears only when the byte budget drops some.
