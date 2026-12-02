---
name: Text to Python recipe, code_judge_result column (llm-judge)
source: studio/frontend/src/features/data-recipes/learning-recipes/text-to-python.json:88
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Text to Python" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

Evaluate generated Python code against the instruction.

Instruction:
{{ instruction }}

Code:
{{ code_implementation }}

## Scores

```json
[
  {
    "name": "Correctness",
    "description": "Follows instruction and is executable",
    "options": {
      "0": "bad",
      "1": "partial",
      "2": "good",
      "3": "excellent"
    }
  }
]
```
