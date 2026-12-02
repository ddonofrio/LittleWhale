---
name: Time context
source: packages/context/time-context/src/index.ts:98, packages/context/time-context/src/request-zone.ts:80, packages/context/time-context/src/timestamp.ts:33
kind: context
used: Appended by the time-context plugin as a user-role message before a model step (agent/pre-step), at most once per `refreshIntervalMs` when that interval is set; it is not a `ctx.systemPrompt.context` registration.
---

Time sampled while preparing turn {{turn}}, step {{step}}: {{timestamp}}
{{browserTimeZoneLine}}
Elapsed since the preceding {{baseline}}: {{elapsed}}.

## {{browserTimeZoneLine}} when every new user message carries the same browser time zone

Browser time zone for this request: {{timeZone}}. Interpret otherwise-unqualified dates and times in this zone.

## {{browserTimeZoneLine}} when the messages carry different browser time zones

Browser time zone for this request: mixed {{JSON.stringify(timeZones)}}. Ask the user to clarify otherwise-unqualified dates and times.

## {{browserTimeZoneLine}} when no browser time zone is available

Browser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.

## Placeholders

{{turn}}: the turn number.
{{step}}: the step number within the turn.
{{timestamp}}: the current time as `YYYY-MM-DDTHH:MM:SS+HH:MM[Zone]`, in the browser time zone when resolved, otherwise the configured or system zone.
{{baseline}}: `model-visible message` on step 1, `step context` on later steps.
{{elapsed}}: time since that baseline as `<d>d <h>h <m>m <s>s` (zero units omitted except seconds), or `unavailable`.
{{timeZone}}: the canonical IANA time zone sent by the browser.
{{JSON.stringify(timeZones)}}: JSON array of the distinct browser time zones.
