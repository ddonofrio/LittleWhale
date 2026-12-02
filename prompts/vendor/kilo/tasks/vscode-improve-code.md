---
name: VS Code Improve Code action
source: packages/kilo-vscode/src/services/code-actions/support-prompt.ts:54
kind: task
used: Sent as the user prompt when the user runs the Improve Code action on a selection in the VS Code editor.
---

Improve the following code from file path ${filePath}:${startLine}-${endLine}
${userInput}

```
${selectedText}
```

Please suggest improvements for:
1. Code readability and maintainability
2. Performance optimization
3. Best practices and patterns
4. Error handling and edge cases

Provide the improved code along with explanations for each enhancement.
