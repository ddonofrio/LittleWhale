---
name: Harness source checkout
source: packages/context/harness-dev-context/src/index.ts:37, packages/context/harness-dev-context/src/index.ts:147
kind: system-section
used: Registered as section `harness:source` (order HARNESS_SOURCE, 10000) by the harness-dev-context plugin when the agent works on a DeepSeek Harness checkout; the checkout path itself is sent separately in the `harness:source` runtime context.
---

The runtime context names the DeepSeek Harness implementation checkout. The checkout location and current working directory are separate values and may differ; never infer the working directory from the checkout path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend DSH itself.

## When a Session already admitted the legacy paragraph

Sessions that committed the earlier value-bearing paragraph keep it verbatim instead of the text above:

The DeepSeek Harness implementation checkout is at {{checkoutPath}}. The checkout location and current working directory are separate values and may differ; never infer the working directory from this path. Use pwd to determine the current working directory. Use this checkout only to inspect or extend DSH itself.

## Retirement notice

The harness-development instructions no longer apply.

## Placeholders

{{checkoutPath}}: the checkout path as it was embedded by the earlier release.
