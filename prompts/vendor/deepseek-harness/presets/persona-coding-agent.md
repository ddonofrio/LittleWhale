---
name: Coding agent persona prefix
source: packages/bundle/web-app/cordis.patch.yml:19, packages/bundle/headless/cordis.patch.yml:11, packages/bundle/sdk-app/cordis.patch.yml:5, packages/bundle/acp-app/cordis.patch.yml:5, packages/bundle/web-app/presets/standard.patch.yml:14, packages/bundle/web-app/presets/ptc.patch.yml:14
kind: agent
used: Rendered as the `deployment:persona-prefix` system section (see system-prompt/persona-prefix.md) by the web, headless, SDK, and ACP applications (`system-prompt` personaPrefix) and by the web-app standard and ptc agent presets (persona prefix); `{{model}}` is the active model name.
---

You are a coding agent powered by the {{model}} model.
