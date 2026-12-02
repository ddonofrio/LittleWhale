---
name: Structured Outputs + Jinja Expressions recipe, ticket column (llm-structured)
source: studio/frontend/src/features/data-recipes/learning-recipes/structured-outputs-jinja.json:77
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Structured Outputs + Jinja Expressions" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

Create a realistic support ticket from {{ user_full_name }} using the {{ platform }} platform. Impact scope is {{ impact_scope }}.

## Output format

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "issue_title",
    "issue_summary",
    "category",
    "priority"
  ],
  "properties": {
    "issue_title": {
      "type": "string",
      "description": "Short title of issue"
    },
    "issue_summary": {
      "type": "string",
      "description": "1-2 sentence summary"
    },
    "category": {
      "type": "string",
      "enum": [
        "account",
        "billing",
        "api",
        "infra"
      ],
      "description": "Issue category"
    },
    "priority": {
      "type": "string",
      "enum": [
        "P1",
        "P2",
        "P3"
      ],
      "description": "Urgency level"
    }
  }
}
```
