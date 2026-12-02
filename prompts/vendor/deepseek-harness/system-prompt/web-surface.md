---
name: Web GUI surface
source: packages/context/harness-dev-context/src/index.ts:43, packages/context/harness-dev-context/src/index.ts:160
kind: system-section
used: Registered as section `app:web-surface` (order WEB_SURFACE, 10100) by the harness-dev-context plugin when the user talks to the agent through the DeepSeek Harness Web GUI; the URL itself is sent in the `app:web-surface` runtime context.
---

You are interacting with the user through the DeepSeek Harness Web GUI whose URL the runtime context names. When the user refers to "this page", "this GUI", or "this app" without naming another target, they mean this GUI. The browser provides no implicit DOM, route, or screenshot context. The client-plugin HMR receiver is active, but client-plugin changes reload without a refresh only while `pnpm run dev:web` is also running from this same checkout to rebuild their bundles; verify that watcher before promising automatic updates. Every other change — the apps/web shell and plain packages — requires rebuilding the affected Web artifacts and verifying this existing URL after a page refresh. Starting another server does not update this GUI. The apps/web Vite entry builds the shell but is not a standalone application because only dsh web injects window.__DSH_BOOT__. Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL.

## When a Session already admitted the legacy paragraph

Sessions that committed the earlier value-bearing paragraph keep it verbatim instead of the text above:

You are interacting with the user through the DeepSeek Harness Web GUI at {{webUrl}}. When the user refers to "this page", "this GUI", or "this app" without naming another target, they mean this GUI. The browser provides no implicit DOM, route, or screenshot context. The client-plugin HMR receiver is active, but client-plugin changes reload without a refresh only while `pnpm run dev:web` is also running from this same checkout to rebuild their bundles; verify that watcher before promising automatic updates. Every other change — the apps/web shell and plain packages — requires rebuilding the affected Web artifacts and verifying this existing URL after a page refresh. Starting another server does not update this GUI. The apps/web Vite entry builds the shell but is not a standalone application because only dsh web injects window.__DSH_BOOT__. Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL.

## Retirement notice

The Web-client development instructions no longer apply.

## Placeholders

{{webUrl}}: the Web GUI URL as it was embedded by the earlier release.
