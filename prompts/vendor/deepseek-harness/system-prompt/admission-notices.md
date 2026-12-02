---
name: System-prompt admission notices
source: packages/core/system-prompt/src/admission.ts:62, packages/core/system-prompt/src/admission.ts:136, packages/core/system-prompt/src/index.ts:742
kind: context
used: Sent as text blocks inside appended system messages when the registered system-prompt sections change during a Session (a section changes, is withdrawn, retires, or a complete-prompt section enters or leaves).
---

## Section text changed (default replacement notice)

Sent before the new text of a section whose text changed, unless the section defines its own `replacement` notice.

The following replaces the earlier instructions from {{sectionName}}.

## Section text emptied (default withdrawal notice)

Sent when a previously admitted section now renders empty text, unless the section defines its own `replacement` notice.

The earlier instructions from {{sectionName}} no longer apply.

## Section registration removed (default retirement notice)

Sent when no registration of a previously admitted section remains, unless the disposed section defined its own `retirement` text (see the individual section files).

The earlier instructions from {{sectionName}} no longer apply.

## Whole-prompt supersession: no instructions remain

From this point onward, none of the earlier system-prompt sections apply.

## Whole-prompt supersession: a complete system prompt takes over

From this point onward, the following complete system prompt replaces all earlier system-prompt sections.

## Whole-prompt supersession: ordinary sections take over again

From this point onward, the following system-prompt sections replace all earlier system-prompt sections.

## Placeholders

{{sectionName}}: the registered section name, e.g. `tool:bash` or `harness:source`.
