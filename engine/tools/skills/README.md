# skills

## What it does

Two tools over the skills the [skills feature](../../features/skills/README.md) finds:

- `skill`: loads a skill's instructions, a page at a time, or reads another file of its folder.
- `create_skill`: writes a new skill into the first skill folder, never over one that exists.

## How to use it

Name the tools in an agent's `tools`. Where skills are, the duplicate rule, the page size, and whether an agent may create skills are the skills feature's options (`skillRoots`, `skillDuplicateRule`, `skillLoadPageChars`, `skillCreate`, `skillsEnabled`), read whether or not that feature is mounted; the catalog the model chooses from is that feature's.

| Tool | Parameters | Classes |
|---|---|---|
| `skill` | `name`; `resource` (a file of the skill's folder, SKILL.md by default); `offset` (the next page's start) | `valid`, `resource`, `offset`, `invalid-arguments`, `failure` (no such skill), `boundary` (a path out of the folder), `limits` (the page size), `live` |
| `create_skill` | `name`, `description`, `instructions` | `valid`, `invalid-arguments` (a bad name), `failure` (a name that exists), `boundary` (withheld without `skillCreate`), `live` |

The first page of a skill is DeepSeek Harness's block, followed, when the skill goes on, by the call that reads the next page:

```
<skill_content name="deploy">
<skill_resources>
Base directory for this skill: /work/site/.littlewhale/skills/deploy
Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.
</skill_resources>

<skill_instructions>
…
</skill_instructions>
</skill_content>

Resource continues. Call skill again with name="deploy", resource="SKILL.md", offset=8000.
```

Later pages, and other files, are Unsloth Studio's page: `Skill: …`, `Resource: …`, `Characters: 8000-16000 of 20000`, then the text. A file the folder does not hold is answered with `Skill resource 'guide.md' was not found in the skill's folder. Chat attachments are not skill resources. Files in this skill: SKILL.md, ref/guide.md.` `create_skill` answers `Created Agent Skill 'release-notes' at <folder>. It is enabled and ready to use.`

## How it works

`compile` withholds both tools, with a note, from an agent whose skills are off, and `create_skill` from one without `skillCreate`; it mounts [plugin.mjs](plugin.mjs) with the folders resolved ([features/skills/config.mjs](../../features/skills/config.mjs)). The plugin discovers skills at each call, so a skill written a moment ago loads. A skill whose folder is outside the environment has its files copied into `<environment>/.littlewhale/skills/<name>` before its first page is returned, and the block names that copy. [create.mjs](create.mjs) checks a draft as Unsloth Studio does and writes `<first folder>/<name>/SKILL.md`, refusing a name any folder holds. Descriptions and parameters come from the library ([texts.mjs](texts.mjs)): `skill` is [`tools/littlewhale/other/skill.json`](../../../tools/littlewhale/other/skill.json), `create_skill` Unsloth Studio's [`create-skill.json`](../../../tools/vendor/unsloth-studio/other/create-skill.json).

## What it took from which project

`skill` merges DeepSeek Harness's `skill` (its name, `name` parameter, and `<skill_content>` block; MIT) with Unsloth Studio's `read_skill` (`resource`, `offset`, pages, the missing-file listing; AGPL-3.0, commit 2453070); [provenance.md](../../docs/provenance.md) records why. `create_skill` is ported from Unsloth Studio (`core/inference/skills.py`, `tools.py`).

## Limits

- `skill` reads UTF-8 text files up to 2 MB; it does not run scripts.
- A skill copied into the environment is copied again at each load, over the earlier copy.
- `create_skill` writes only a SKILL.md; other files of a skill are written with the agent's own file tools.
