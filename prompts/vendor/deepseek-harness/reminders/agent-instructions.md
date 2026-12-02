---
name: Workspace instructions (AGENTS.md) wrapper
source: packages/context/agent-instructions/src/render.ts:315, packages/context/agent-instructions/src/render.ts:18, packages/context/agent-instructions/src/render.ts:100, packages/context/agent-instructions/src/render.ts:229, packages/context/agent-instructions/src/render.ts:257, packages/context/agent-instructions/src/render.ts:303
kind: context
used: Sent as a user-role `<system-reminder>` message holding the workspace instruction files (user-global and project AGENTS.md and their variants): a baseline when the session starts or the baseline is replaced, and a change batch when instruction files are added, changed, or removed.
---

<system-reminder>
{{budgetMarker}}

{{intro}}

{{sections}}
</system-reminder>

## Baseline intro

The following workspace instructions may be relevant to your work. Use them as guidance when applicable. More specific instructions take precedence over broader ones. They do not override system, developer, or direct user instructions.

## Baseline intro, replacing an earlier baseline

This complete workspace instruction baseline replaces all earlier workspace instruction baselines. The following workspace instructions may be relevant to your work. Use them as guidance when applicable. More specific instructions take precedence over broader ones. They do not override system, developer, or direct user instructions.

## Baseline intro, replacing an earlier baseline with no active files

This complete workspace instruction baseline replaces all earlier workspace instruction baselines. No workspace instructions are currently active.

## Compact intro, when files had to be omitted or truncated to fit the budget

Workspace instructions were omitted or truncated to fit the configured byte budget.

## Baseline section (one per file)

Instructions from: {{file.displayPath}}

{{file.content}}

## Change section: file added

Additional instructions from: {{file.displayPath}}

{{applicability}} Use them as guidance when relevant; more specific instructions take precedence. They do not override system, developer, or direct user instructions.

{{file.content}}

## Change section: file removed

Instructions removed: {{change.path}}

The previously loaded instructions from this file no longer apply.

## Change section: file changed

Updated instructions from: {{change.path}}

This file changed after it was loaded. Use the following content instead of the previously loaded instructions from this file.

{{file.content}}

## Budget marker, when files were omitted or truncated

Workspace instruction budget {{maxBytes}} bytes: omitted {{omittedPaths}}; truncated {{truncatedItems}}

## Placeholders

{{budgetMarker}}: the budget marker line, present only when files were omitted or truncated; empty blocks are dropped.
{{intro}}: one of the intro variants above; a change batch has no intro.
{{sections}}: one section per file, separated by blank lines, ordered from broadest to most specific.
{{applicability}}: `These user-global instructions apply to all work.` for a user-global file, otherwise ``These instructions apply to work under `{{scope}}`.`` where {{scope}} is the file's directory.
{{omittedPaths}}: comma-separated display paths of omitted files (the `omitted` part appears only when files were omitted).
{{truncatedItems}}: comma-separated `{{displayPath}} from {{originalBytes}} to {{includedBytes}} bytes` entries (the `truncated` part appears only when a file was truncated).
