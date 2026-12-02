---
name: Text to Python recipe, instruction column (llm-text)
source: studio/frontend/src/features/data-recipes/learning-recipes/text-to-python.json:69
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Text to Python" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

Write one clear Python coding instruction.
Domain: {{ domain }}
Task type: {{ task_type }}

Keep it practical and specific.
Return only the instruction without any code.
