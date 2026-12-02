---
name: Question tool
source: packages/opencode/src/tool/question.txt
kind: tool
used: Sent as the description of the `question` tool in the app, CLI, desktop, and VS Code clients (or when the question tool is enabled by flag).
---

Use this tool when you need to ask the user questions during execution. This allows you to:
1. Gather user preferences or requirements
2. Clarify ambiguous instructions
3. Get decisions on implementation choices as you work
4. Offer choices to the user about what direction to take.

Usage notes:
- When `custom` is enabled (default), a "Type your own answer" option is added automatically; don't include "Other" or catch-all options
- Answers are returned as arrays of labels; set `multiple: true` to allow selecting more than one
- If you recommend a specific option, make that the first option in the list and add "(Recommended)" at the end of the label
- Header must be 30 characters or less (maxLength: 30)

## Parameters

- questions: Questions to ask
- questions[].question: Complete question
- questions[].header: Very short label (max 30 chars)
- questions[].options: Available choices
- questions[].options[].label: Display text (1-5 words, concise)
- questions[].options[].description: Explanation of choice
- questions[].options[].labelKey: Optional i18n key for the label; clients translate and still reply with `label`
- questions[].options[].descriptionKey: Optional i18n key for the description
- questions[].options[].mode: Optional agent/mode name to pre-select in the UI when this option is picked
- questions[].multiple: Allow selecting multiple choices
- questions[].default: Exact option label to preselect for a single-select question. Use for a recommended answer; the user must still confirm. Ignored when multiple is true or the label is unknown.
- questions[].questionKey: Optional i18n key for the question text; clients fall back to `question` when missing
- questions[].headerKey: Optional i18n key for the header; clients fall back to `header` when missing
