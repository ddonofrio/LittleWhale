---
name: Current working directory
source: packages/session/working-directory/src/index.ts:213, packages/session/working-directory/src/index.ts:121
kind: context
used: Registered as required runtime context `working-directory:current` (order WORKING_DIRECTORY, 100) by the working-directory service; always leads the runtime-context snapshot and stays even when optional runtime context is disabled.
---

Current working directory: {{JSON.stringify(cwd)}}.

## Without an agent

The context renders empty text.

## Placeholders

{{JSON.stringify(cwd)}}: the JSON-quoted absolute working directory of the Session.
