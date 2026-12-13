# A prompt with an empty name shows its file name in its window

A prompt file whose front matter had `name:` with nothing after it opened in a window without a title, and a tool that used it linked to it with an empty name: `readPrompt` in [`web/prompt-library.mjs`](../../web/prompt-library.mjs) fell back to the file's name with `??`, which lets an empty string through. The list of prompts already showed the file's name for such a file, and [`prompts/README.md`](../../prompts/README.md) promises it.

The fallback is now a function of its own, `withName`, and uses `||`: a missing or empty name gives the file's label, and a real name is kept. [`web/tests/prompt-library.test.mjs`](../../web/tests/prompt-library.test.mjs) tests it; the test fails with `??`.

The fix came from pull request 15 of [Self-Improvement](../../docs/self-improvement.md)'s tuning runs, the first one made under its final rules. Its review reproduced the fault on a running server and kept the fix as it was. The pull request's own tests were replaced: they wrote a file into the repository's `prompts/` folder while other tests read it, and its end-to-end test started a server on the user's real home folder and a fixed port.
