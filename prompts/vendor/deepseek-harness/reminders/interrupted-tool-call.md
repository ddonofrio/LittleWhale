---
name: Interrupted tool call result
source: packages/core/session/src/repair.ts:32
kind: context
used: Recorded as the synthetic error result of a tool call left without a result, when the Session closes an open turn after a crash (interrupted) or seeds a fork cut inside an open turn (forked).
---

## Interrupted, call recorded as started

The tool call was interrupted after it was recorded, but no result was durably recorded. Its outcome is unknown. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly.

## Interrupted, call not recorded as started

The tool call was interrupted before the Harness recorded it as started. Retry it if it is still needed.

## Forked, call recorded as started

The history inherited by this branch records this tool call starting but does not include its result. The parent session may have completed it after the fork point. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly.

## Forked, call not recorded as started

The history inherited by this branch has no record of this tool call starting. The parent session may have executed it after the fork point. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly.
