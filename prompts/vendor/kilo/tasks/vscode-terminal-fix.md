---
name: VS Code Fix Terminal Command action
source: packages/kilo-vscode/src/services/code-actions/support-prompt.ts:80
kind: task
used: Sent as the user prompt when the user runs the Fix This Command action on terminal content in VS Code.
---

${userInput}
Fix this terminal command:
```
${terminalContent}
```

Please:
1. Identify any issues in the command
2. Provide the corrected command
3. Explain what was fixed and why
