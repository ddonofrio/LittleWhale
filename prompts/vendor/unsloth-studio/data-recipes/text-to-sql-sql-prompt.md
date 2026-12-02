---
name: Text to SQL recipe, sql_prompt column (llm-text)
source: studio/frontend/src/features/data-recipes/learning-recipes/text-to-sql.json:96
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Text to SQL" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

## System

You create clear, realistic business SQL tasks for training data.

## User

Generate one natural-language SQL task.
Context:
- Domain: {{ domain }}
- Topic: {{ topic }}
- Task type: {{ sql_task_type }}
Rules:
- Must start exactly with: "{{ instruction_phrase }}"
- Make it specific and practical.
- Mention expected business outcome.
- Keep it 1-2 sentences.
- Do not include SQL code.
- Output only the instruction text.
