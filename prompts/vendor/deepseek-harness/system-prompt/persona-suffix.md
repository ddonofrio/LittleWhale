---
name: Deployment persona suffix
source: packages/core/system-prompt/src/index.ts:526, packages/preset/persona/src/index.ts:61
kind: system-section
used: Registered as section `deployment:persona-suffix` (order DEPLOYMENT_PERSONA_SUFFIX, 10200) by the SystemPrompt service from its `personaSuffix` config, and overridden by the preset/persona plugin from its own config; it closes the system prompt after all first-party guidance.
---

{{personaSuffix}}

## Placeholders

{{personaSuffix}}: deployment-authored persona text from config (`systemPrompt.personaSuffix`, or the persona plugin's `suffix` option). The built-in default is empty, so the section contributes nothing unless a bundle preset or cordis.yml supplies it. The text may reference strict prompt variables such as `{{model}}` and `{{provider}}`.
