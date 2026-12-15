# The stream test waits for the stream's closing event

"Reasoning and text stream before the answer resolves" asserted that the last stream event seen when the answer resolved was the stream's `end`. The closing event and the answer travel apart, so on a busy machine the answer came first: the test failed one run in three in two checkouts while a training and another suite shared the machine, and passed on a quiet one. The reasoning and the text had always arrived in full before the answer; only the closing marker lagged.

- [`engine/host/e2e/turns.e2e.mjs`](../../engine/host/e2e/turns.e2e.mjs): the test still asserts that the reasoning and the text streamed whole before the answer resolved and that the stream started first; it then waits for the closing event and asserts it is the stream's last.

Six runs in a row passed under the load that failed it; the file passes 7 of 7.
