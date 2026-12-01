# Development log

This folder is the development log of the fork. Each entry records one piece of development work: what changed and why. The log starts with the [fork from DeepSeek Harness](2026-11-22-fork-from-deepseek-harness.md); earlier history belongs to the upstream project.

## Adding an entry

Every change that alters behavior, structure, or tooling adds one entry in the same commit.

- Name the file `YYYY-MM-DD-short-topic.md`, using the date of the change, directly in this folder.
- Start with a `# Title` line naming the change.
- State what changed, why, and anything left for later in a few short paragraphs or bullets. Link the code, package READMEs, or [design decisions](../../vendor/deepseek/docs/decisions/README.md) involved instead of restating them.
- Write in English, in the past tense.

Mechanical edits such as typo fixes, formatting, and regenerated files need no entry.

Entries are a record, not a specification. Durable rationale that future work must follow belongs in a [design decision](../../vendor/deepseek/docs/decisions/README.md), and current behavior belongs in the code, package READMEs, and subsystem pages. Correct an entry only when it states something false about the change it records.
