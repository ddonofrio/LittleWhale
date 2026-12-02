---
name: VS Code Fix Code action
source: packages/kilo-vscode/src/services/code-actions/support-prompt.ts:40
kind: task
used: Sent as the user prompt when the user runs the Fix Code action on a selection in the VS Code editor, including the diagnostics VS Code reports for that range.
---

Fix any issues in the following code from file path ${filePath}:${startLine}-${endLine}
${diagnosticText}
${userInput}

```
${selectedText}
```

Please:
1. Address all detected problems listed above (if any)
2. Identify any other potential bugs or issues
3. Provide corrected code
4. Explain what was fixed and why

## ${diagnosticText} when diagnostics exist

Empty when there are no diagnostics. Otherwise a leading newline, then one line per diagnostic (source defaults to Error; the code suffix appears only when the diagnostic has a code).

Current problems detected:
- [{{d.source || "Error"}}] {{d.message}} ({{d.code}})
