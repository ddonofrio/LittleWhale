---
name: Skill content block
source: packages/skill/skill/src/index.ts:173, packages/skill/skill/src/index.ts:188, packages/skill/tool-skill/src/index.ts:210
kind: context
used: Injected as a user-role instructions message after the user's prompt when the user invokes a skill directly; the same block is the `skill` tool's result when the model loads a skill.
---

<skill_content name="{{skill.name}}">
<skill_resources>
{{resourceHint}}
</skill_resources>

<skill_instructions>
{{skill.content}}
</skill_instructions>
</skill_content>

## Resource hint: no resource base

Resources for this skill are managed by provider "{{skill.provider}}".
Load referenced resources only as needed.

## Resource hint: directory base

Base directory for this skill: {{base.path}}
Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.

## Resource hint: URL base

Base URL for this skill: {{base.url}}
Resolve relative URLs mentioned by this skill against the base URL before using them. Load referenced resources only as needed.

## Resource hint: opaque base

Resources for this skill: {{base.description}}
Load referenced resources only as needed.

## Placeholders

{{resourceHint}}: one of the resource hint variants above (interpolated values are escaped so they cannot open or close tags).
{{skill.content}}: the skill body, embedded verbatim.
