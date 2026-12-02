---
name: Instruction from Answer recipe, generated_instruction column (llm-text)
source: studio/frontend/src/features/data-recipes/learning-recipes/instruction-from-answer.json:42
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Instruction from Answer" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

Based on this target answer:
{{ output }}

Write one high-quality plain text short and brief user instruction that this answer would satisfy.
Return only the instruction.
