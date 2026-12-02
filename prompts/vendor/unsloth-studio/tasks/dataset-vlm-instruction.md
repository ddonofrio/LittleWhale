---
name: Vision dataset instruction
source: studio/backend/utils/datasets/llm_assist.py:172
kind: task
used: Sent as a single user message to an ephemeral helper GGUF model (Qwen3.5-4B by default, temperature 0.1, thinking off) when Studio cannot guess the instruction for an image dataset heuristically.
---

You are a dataset analyst. Given a vision-language dataset, generate ONE instruction sentence that describes what the model should do with each image.

Dataset: {{dataset_name}}
Columns: {{column_names}}

{{formatted}}Write ONE instruction sentence. Examples:
- "Solve the math problem shown in the image and explain your reasoning."
- "Transcribe all text visible in this image."
- "Answer the question about this image."

Respond with ONLY the instruction sentence, nothing else.

## Notes

`{{formatted}}` lists up to 5 rows as `Sample {{i}}:` followed by `  {{col}}: {{value}}` lines and a blank line.
