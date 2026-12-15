# The make-a-repository test waits for the pause

"A started board whose folder holds files asks to make it a repository, and goes on once it is made" waited for the pump's question and then asserted, on that same read, that the board was paused. The pump writes its question and then pauses, so on a busy machine a read fell between the two: the test failed three times in a day while other suites shared the machine, each time with the question there and `paused` still false, and passed alone.

- [`web/tests/boards-routes.test.mjs`](../../web/tests/boards-routes.test.mjs): the test waits for the question on a paused board, within the same minute it already allowed, and then asserts the question's text and folder as before.

The test passes ten runs in a row, and the file passes whole while another suite runs.
