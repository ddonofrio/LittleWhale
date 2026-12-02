---
name: Hub dataset training system prompt
source: studio/backend/hub/utils/llm_assist.py:320
kind: task
used: Third pass of the Hub dataset conversion advisor, on the same helper model, when the dataset is not conversational: writes the system prompt that will be added to every training example.
---

Write a concise system prompt for fine-tuning.

Dataset type: {{dataset_type}}
Task: {{task_description}}
User input columns: {{user_cols}}
Assistant output columns: {{assistant_cols}}

Write only the system prompt text.
