---
name: VS Code Explain Terminal Command action
source: packages/kilo-vscode/src/services/code-actions/support-prompt.ts:91
kind: task
used: Sent as the user prompt when the user runs the Explain This Command action on terminal content in VS Code.
---

${userInput}
Explain this terminal command:
```
${terminalContent}
```

Please provide:
1. What the command does
2. Explanation of each part/flag
3. Expected output and behavior
