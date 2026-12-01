---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-29-coding-pair-lead-reminder

## Summary

Adds a persisted source kind for the coding-pair lead reminder.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-29-coding-pair-lead-reminder
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-19-cua-input-notices"
    after: "5e2733d9db4ea5acb5c8d18f46072ea42bb77fe305a0aaf0380075a86840e4f2"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-19-cua-input-notices"
    after: "922732764793c751b75c860da3c13039e36b6f79c15e4af6c502776d30727c3f"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-19-cua-input-notices"
    after: "00e8dd4c3cd0107a9bb3f84a18fd6d7845d27dd7a6912fbb33b2f08187b453b6"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-19-cua-input-notices"
    after: "6100897c686d3a1166e22618cf3a4c974dcbd438fcf5234cc221e9af31541876"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid and new readers preserve their established meaning. Older v4 readers admit and preserve every nonempty producer-owned source kind, include the reminder as ordinary user-role model context, and consumers fall through unknown kinds. The new source is attribution for reminder text and does not change the meaning of an existing kind, so mixed old and new records remain safe without a format-version increase.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/session/session-format-v3-to-v4/tests/message-sources.spec.ts packages/subagent/tool-subagent/tests/tool-subagent.spec.ts passed 73 tests, including direct unknown-source admission and retention plus one-reminder-per-step behavior. pnpm exec vitest run --config vitest.e2e.config.ts apps/cli/tests/web-agent-presets.e2e.ts passed 53 tests. pnpm run test:snapshot -t pair-of-coders passed 1 focused snapshot test.

<a id="dev-note"></a>
## Dev Note

None.
