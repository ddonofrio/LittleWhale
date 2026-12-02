---
name: Translation with a dedicated Hy-MT model
source: studio/frontend/src/features/translate/translate-text.ts:80
kind: task
used: Sent as a single user message per passage (and per detected name when keeping names) when the Translate page uses a dedicated Hy-MT translation model.
---

## Without a style

{{referenceBlock}}Translate the following text into {{targetName}}. Note that you should only output the translated result without any additional explanation:

{{text}}

## With a mode or tone

{{referenceBlock}}Please translate the following text into {{targetName}}. Note that the translation style must strictly conform to [{{style}}]:

{{text}}

## Reference block (when keeping names)

Reference the following translations:
{{source}} translates to {{target}}
{{source}} translates to {{target}}

## Notes

`{{referenceBlock}}` (translate-names.ts:68) is empty unless names are kept, and then ends with a blank line. `{{style}}` joins with `; ` any of: `literal, word for word`, `natural and idiomatic, conveying the meaning rather than the wording`, `formal and professional`, `casual and conversational`. A user-edited prompt replaces the instruction, with `{target_language}` and `{source_language}` filled in.
