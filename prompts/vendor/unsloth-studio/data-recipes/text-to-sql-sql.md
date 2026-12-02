---
name: Text to SQL recipe, sql column (llm-code)
source: studio/frontend/src/features/data-recipes/learning-recipes/text-to-sql.json:106
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Text to SQL" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

## System

You are an expert SQL engineer. Produce correct, runnable SQL only.

## User

Write SQL for this instruction:
{{ sql_prompt }}
Return ONE SQL script with this exact structure:
-- SCHEMA
[CREATE TABLE statements]
[INSERT statements with sample rows]
-- QUERY
[final SELECT query solving the instruction]
Rules:
- Use 2-3 tables max.
- Use realistic snake_case names.
- Include 5-8 rows of sample data per table.
- Query must match task type "{{ sql_task_type }}".
- Use only tables/columns you created.
- No markdown fences.
- No explanation text outside SQL comments shown above.
