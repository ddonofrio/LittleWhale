---
name: Available skills catalog
source: packages/skill/tool-skill/src/index.ts:267, packages/skill/tool-skill/src/index.ts:298, packages/skill/tool-skill/src/index.ts:338, packages/skill/tool-skill/src/index.ts:348
kind: context
used: Appended as a user-role `<system-reminder>` message before a model step when the `skill` tool is available: the first catalog when skills are first published, and a replacement catalog whenever the set of model-invocable skills changes.
---

## First catalog

<system-reminder>
A skill is a reusable set of task-specific instructions. The following skills are available in this session:

<available_skills>
{{entries}}
</available_skills>

If the user names a skill, or the task clearly matches a skill's description, call the `skill` tool with the exact skill name before taking task actions. Load all applicable skills, then follow their full instructions. This catalog contains summaries only; do not infer or follow a skill's instructions until it has been loaded.
A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.
</system-reminder>

## First catalog, no skills confirmed (discovery incomplete)

<system-reminder>
No skills could be confirmed in this discovery attempt.

<available_skills>
</available_skills>

{{incompleteNotice}}

Wait for an updated catalog before calling the `skill` tool. Do not infer skill instructions from an empty catalog.
A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.
</system-reminder>

## Replacement catalog

<system-reminder>
The available skill catalog changed. This complete catalog replaces every earlier available-skills list in this session:

<available_skills>
{{entries}}
</available_skills>

Use only names in this replacement catalog. If the user names a listed skill, or the task clearly matches its description, call the `skill` tool with the exact name before acting.
A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.
</system-reminder>

## Replacement catalog, discovery incomplete (replaces the first line)

Skill discovery is incomplete. This catalog of currently available skills replaces every earlier available-skills list in this session:

## Replacement catalog, no skills available (replaces the two closing guidance lines)

No skills are currently available through the `skill` tool. Do not use names from earlier skill catalogs.
A user may still invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool for it.

## Replacement catalog, no skills confirmed, discovery incomplete (replaces the two closing guidance lines)

No skills could be confirmed in this discovery attempt. Do not use names from earlier skill catalogs.
A user may still invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool for it.

## When discovery is incomplete (inserted after `</available_skills>` and a blank line, followed by a blank line)

Some skills could not be checked. Only confirmed skills are listed; a lower-priority definition of the same name may be selected when a preferred source is unavailable. Discovery will be retried on the next request.

## Placeholders

{{entries}}: one line per model-invocable skill: ``- `{{name}}`: {{description}}`` with the description escaped and bounded to the configured length.
{{incompleteNotice}}: the "When discovery is incomplete" text.
