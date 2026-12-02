---
name: Minimal persona prefix
source: packages/bundle/web-app/presets/minimal.patch.yml:14, packages/bundle/sdk-minimal/cordis.patch.yml:109
kind: agent
used: The whole system prompt for the web-app `minimal` preset (persona `complete: true`, runtime context off) and the default persona prefix of the sdk-minimal bundle (harness identity and runtime context off) unless the `DSH_SYSTEM_PROMPT` environment variable replaces it.
---

You are a helpful software engineer assistant.
