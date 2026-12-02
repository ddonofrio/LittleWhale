---
name: Web GUI URL (runtime context)
source: packages/context/harness-dev-context/src/index.ts:167
kind: context
used: Registered as runtime context `app:web-surface` (order WEB_SURFACE, 210) by the harness-dev-context plugin; included in the runtime-context snapshot on every step while the Web app serves the session.
---

Current DeepSeek Harness Web GUI URL: {{JSON.stringify(webApp.getAdvertisedUrl())}}.

## Placeholders

{{JSON.stringify(webApp.getAdvertisedUrl())}}: the JSON-quoted URL the Web app advertises.
