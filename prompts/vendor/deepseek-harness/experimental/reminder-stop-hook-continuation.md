---
name: Stop hook continuation fallback
source: packages/experimental/hooks-claude-code/src/index.ts:288, packages/experimental/hooks-codex/src/index.ts:278
kind: context
used: Steered into the conversation as a user message when a Claude Code or Codex-style Stop hook blocks the turn from ending without giving a reason (with a reason, the hook's own text is sent instead).
---

continue: blocked by Stop hook
