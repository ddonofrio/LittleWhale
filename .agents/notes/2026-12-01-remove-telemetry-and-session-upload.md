# Remove telemetry and Session-log upload to DeepSeek

The harness no longer sends usage data, Session logs, or installation identity to DeepSeek-operated services.

- Removed the OTel stack: `packages/telemetry/otel`, `session-telemetry`, `session-telemetry-otel` (feedback-gated Session-log export to `dsh-otel-collector.deepseeksvc.com`), and the Desktop product analytics pair `host/product-telemetry-otel` and `client/product-analytics`. Every `track(...)` call in the Client packages and the Desktop shell is gone, as is the `DSH_TELEMETRY_*` environment switch and `ProfileContext.telemetryDisabledEnv`.
- Removed the official-API request metadata: `session-log-deepseek` (the default-on `dsh_session_log` upload), `plugin-package-inventory-deepseek` (`dsh_plugin_packages`), the `deepseek-llm-api-extensions` registry that carried both, and the Settings toggle `client/ui-settings-session-log`.
- Removed `identity/anonymous-user-id`. `llm-deepseek` no longer sends the `x-deepseek-harness-user-id`, `x-deepseek-harness-session-id`, or `x-deepseek-harness-compact` headers; `/feedback` acknowledges only the Session id.
- Feedback stays in the local Session log. The [canonical feedback log decision](../../vendor/deepseek/docs/decisions/architecture/2026-09-05-canonical-feedback-log.md) was rewritten without delivery; the decisions that only covered upload and OTel were deleted with the code.
- `session-log-deepseek/delivery-accepted` is now declared in `@deepseek-ai/dsh-session` as a retired event with no writer, so logs written by released builds stay readable and the format migrations keep carrying it.
- The dynamic-tool cache e2e fixture now observes the Messages body by wrapping `fetch` instead of registering a request extension.

Left for later: `docs/dependency-catalog.json` still records the resolution of the published upstream `@deepseek-ai/dsh` package and lists the removed packages; it can only be refreshed from a published build of this fork. Recorded-session snapshots that contained delivery markers were refreshed; the Python single-executable snapshots under `scripts/snapshots/` need a refresh on a machine that can build the executable.
