---
name: Deployment persona prefix
source: packages/core/system-prompt/src/index.ts:520, packages/preset/persona/src/index.ts:55
kind: system-section
used: Registered as section `deployment:persona-prefix` (order DEPLOYMENT_PERSONA_PREFIX, 0) by the SystemPrompt service from its `personaPrefix` config, and overridden by the preset/persona plugin from its own config; it comes right after the harness identity and before all first-party guidance.
---

{{personaPrefix}}

## Placeholders

{{personaPrefix}}: deployment-authored persona text from config (`systemPrompt.personaPrefix`, or the persona plugin's `prefix` option). The built-in default is empty, so the section contributes nothing unless a bundle preset or cordis.yml supplies it. The text may itself reference strict prompt variables such as `{{model}}` and `{{provider}}`. When the persona plugin sets `complete: true`, this prefix becomes the complete system prompt and every other section (including the suffix) is suppressed. Child agents and the pair-of-coders subagent replace this section with their own role text (see `subagent-*.md`).
