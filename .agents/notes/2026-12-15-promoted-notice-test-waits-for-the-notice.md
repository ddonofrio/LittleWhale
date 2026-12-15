# The promoted-thought test waits for its notice

"Under promote a reply that only thought answers with its thought" asserted, as soon as the answer resolved, that the notice of the promotion had been seen. The notice and the answer travel apart, so on a busy machine the answer came first: the test failed once in a run of the whole end-to-end suite, with no notice seen yet, and passed alone three times out of three. The answer and the message's blocks had always been right; only the notice lagged.

- [`engine/features/abnormal-finish/e2e/abnormal-finish.e2e.mjs`](../../engine/features/abnormal-finish/e2e/abnormal-finish.e2e.mjs): the test still asserts the answer and the message's blocks when the answer resolves; it then waits for the feature's notice and asserts it is the only one and says what it must.

The test passes ten runs in a row; the file passes whole.
