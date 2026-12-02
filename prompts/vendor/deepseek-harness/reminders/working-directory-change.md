---
name: Working directory change notice
source: packages/session/working-directory/src/index.ts:242
kind: context
used: Injected into the agent's next step when the session's working directory changes, or when an unavailable working directory is replaced.
---

## Directory changed

The working directory changed from {{JSON.stringify(previous)}} to {{JSON.stringify(directory)}}.

## Previous directory unavailable

The working directory {{JSON.stringify(previous)}} is unavailable. The working directory is now {{JSON.stringify(directory)}}.
