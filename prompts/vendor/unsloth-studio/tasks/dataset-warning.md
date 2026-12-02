---
name: Dataset issue warning
source: studio/backend/utils/datasets/llm_assist.py:282
kind: task
used: Sent as a single user message to the ephemeral helper GGUF model when dataset checks or format conversion find problems, to turn them into a short friendly warning for the user.
---

You are a helpful assistant. A user is trying to fine-tune a model on a dataset.
The following issues were found during dataset analysis:

{{issues_text}}

Dataset: {{dataset_name}}
Modality: {{modality}}{{cols_text}}

Write a brief, friendly explanation of what's wrong and what the user can do about it.
Keep it under 3 sentences. Be specific about the dataset.

## Notes

`{{issues_text}}` is one `- {{issue}}` line per issue; `{{cols_text}}` is `\nColumns: {{column_names}}` when column names are known, else empty.
