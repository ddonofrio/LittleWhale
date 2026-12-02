---
name: Structured Outputs + Jinja Expressions recipe, agent_reply column (llm-structured)
source: studio/frontend/src/features/data-recipes/learning-recipes/structured-outputs-jinja.json:132
kind: data
used: Sent to the column's model once per generated row when a user runs the bundled "Structured Outputs + Jinja Expressions" learning recipe in Recipe Studio ({{ x }} are Jinja references to other columns, rendered per row).
---

Write a concise support reply for ticket '{{ ticket.issue_title }}'. Category: {{ ticket.category }}. Priority: {{ ticket.priority }}. SLA target: {{ sla_target }}. {% if ticket.priority == 'P1' %}Tone must be urgent and action-first.{% else %}Tone must be calm and instructional.{% endif %}

## Output format

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "response",
    "next_action"
  ],
  "properties": {
    "response": {
      "type": "string",
      "description": "Support response to user"
    },
    "next_action": {
      "type": "string",
      "enum": [
        "ask_logs",
        "reset_credentials",
        "escalate",
        "provide_steps"
      ],
      "description": "Primary next action"
    }
  }
}
```
