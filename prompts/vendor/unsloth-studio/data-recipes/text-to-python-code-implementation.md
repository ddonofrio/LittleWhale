---
name: Text to Python recipe, code_implementation column (llm-code)
source: studio/frontend/src/features/data-recipes/learning-recipes/text-to-python.json:78
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Text to Python" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

Write Python code for:
{{ instruction }}

Requirements:
- runnable script or function
- include needed imports
- short comments only where useful
- no markdown fences
