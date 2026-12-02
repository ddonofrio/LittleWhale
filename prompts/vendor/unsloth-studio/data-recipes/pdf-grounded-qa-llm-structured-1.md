---
name: PDF Document QA recipe, llm_structured_1 column (llm-structured)
source: studio/frontend/src/features/data-recipes/learning-recipes/pdf-grounded-qa.json:40
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "PDF Document QA" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

Given ONLY this chunk: {{ chunk_text }} generate one answerable question, answer, and exact supporting quote from chunk. If not answerable, skip.

## Output format

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "question",
    "answer",
    "evidence_quote"
  ],
  "properties": {
    "question": {
      "type": "string"
    },
    "answer": {
      "type": "string"
    },
    "evidence_quote": {
      "type": "string"
    }
  }
}
```
