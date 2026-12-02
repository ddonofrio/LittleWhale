---
name: Hub dataset column roles
source: studio/backend/hub/utils/llm_assist.py:260
kind: task
used: Second pass of the Hub dataset conversion advisor, on the same helper model, when the first pass says the dataset needs conversion: maps each column to user, assistant or skip.
---

## System

Assign each dataset column to user, assistant, or skip for LLM fine-tuning. The target/output/answer/label column must be assistant. Return only valid JSON.{{hints}}

## User

CLASSIFICATION:
{{classification_json}}

COLUMNS: {{columns}}

SAMPLE DATA:
{{samples_text}}

Return this JSON shape:
{
  "column_roles": {"<column_name>": "<user|assistant|skip>"},
  "label_mapping": null,
  "notes": "<short reason>"
}

## Notes

`{{hints}}` is the same model-type hint as in hub-dataset-classify.md. The user message is a `textwrap.dedent` of an indented f-string, shown dedented; because the interpolated rows are not indented, the dedent usually removes nothing at runtime and the template lines keep their source indentation.
