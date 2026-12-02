---
name: Mod-submitted prompt framing
source: packages/experimental/claude-code-mods/src/host-ops.ts:395
kind: context
used: Queued as a follow-up user message when a Claude Code mod calls prompt.submit without asUser; with asUser set, the mod's text is sent unframed.
---

Message from the "{{modName}}" mod:
{{text}}
