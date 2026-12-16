# The offline-wait tests wait for the notice that the provider is back

Two end-to-end tests of the offline wait, "a provider that goes away and comes back is waited for, and the turn completes" and "a provider whose host answers that it is not serving is waited for through a restart, as one wait", counted the feature's notices as soon as the answer resolved. The notice that the provider is back and the answer travel apart, so on a busy machine the answer came first and the count was one instead of two: the second test failed one run in three alone while the machine was busy, and once in a run of the whole end-to-end suite. The records of the wait and the answer had always been right; only the notice lagged, as in [the promoted-thought test](2026-12-15-promoted-notice-test-waits-for-the-notice.md).

- [`engine/features/offline-wait/e2e/offline.e2e.mjs`](../../engine/features/offline-wait/e2e/offline.e2e.mjs): both tests still assert the answer and the wait's records when the answer resolves; they then wait for the notice that the provider is back, and count and read the notices after it.

The file passed whole in five runs in a row on the busy machine.
