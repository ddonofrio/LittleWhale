---
name: Hub dataset classification
source: studio/backend/hub/utils/llm_assist.py:206
kind: task
used: First pass of the Hub dataset conversion advisor: sent to an ephemeral helper GGUF model (Qwen3.5-4B by default, temperature 0.1, thinking off) when a Hub dataset's columns cannot be mapped to chat roles heuristically.
---

## System

You are a dataset analyst. Classify the dataset and respond with only a valid JSON object.{{hints}}

## User

Dataset: {{dataset_name}}

DATASET CARD:
{{card_excerpt}}

METADATA:
{{metadata_text}}

COLUMNS: {{columns}}

SAMPLE DATA:
{{samples_text}}

Return this JSON shape:
{
  "dataset_type": "<summarization|question_answering|translation|classification|natural_language_inference|instruction_following|conversational|code_generation|other>",
  "is_conversational": <boolean>,
  "needs_conversion": <boolean>,
  "description": "<one sentence>",
  "task_description": "<one sentence>"
}

## Hints (appended to the system prompt by model type)

Audio model (not Gemma 3n):

HINT: The user is training an AUDIO model. The dataset must contain a column with audio files or paths and one such column should be selected as part of the input.

Embedding model:

HINT: The user is training an EMBEDDING model. Prefer dataset formats such as text pairs for STS, premise/hypothesis/label for NLI, or query and document columns for retrieval.

## Notes

`{{hints}}` is empty unless a hint above applies; it starts with a blank line (studio/backend/hub/utils/llm_assist.py:146). `{{samples_text}}` lists up to 5 rows as `Row {{n}}:` followed by `  {{col}}: {{value}}` lines. The user message is a `textwrap.dedent` of an indented f-string, shown dedented; because the interpolated rows are not indented, the dedent usually removes nothing at runtime and the template lines keep their source indentation.
