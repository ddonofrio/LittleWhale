---
name: Project instruction files
source: packages/opencode/src/session/instruction.ts:209
kind: system
used: Wraps each loaded instruction file (AGENTS.md and configured instruction paths or URLs) added to the system prompt, and each nested instruction file attached when the Read tool opens a file below it (instruction.ts:257).
---

Instructions from: {{path or URL}}
{{file contents}}
