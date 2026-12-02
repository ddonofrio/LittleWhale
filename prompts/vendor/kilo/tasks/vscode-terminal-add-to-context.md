---
name: VS Code Add Terminal Content to Context action
source: packages/kilo-vscode/src/services/code-actions/support-prompt.ts:74
kind: task
used: Appended to the chat input when the user adds terminal output to the Kilo chat in VS Code, and sent as part of the user's next message.
---

${userInput}
Terminal output:
```
${terminalContent}
```
