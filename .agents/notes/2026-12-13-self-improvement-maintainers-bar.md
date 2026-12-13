# Self-Improvement held to a maintainer's bar

The first ten pull requests `qwen/qwen4-35b-a3b` made through [Self-Improvement](../../docs/self-improvement.md) were each reviewed as their maintainer would review them, from every side (does it make sense, should it cover more, is it right as it is). One test of the lot was worth keeping. The others failed in a few repeated ways:

- **Tests for code no value can reach.** A tool's arguments are checked against its declared parameters before the tool's code runs, so a test of what the tool does with a number where a string belongs pins dead code.
- **Tests that repeat a test, or assert nothing** that could fail.
- **Fixes for what nobody meets**: a wording, a cosmetic fault, a record shape that its only writer never writes.
- **A fix that rewrote what was right** for the values that worked.
- **Log entries that said more than was checked**, and files without a final line break.

Two later pull requests under the first stricter prompts showed two more. **A harm that was told, not seen**: one "fixed" the name of a cache folder that looked odd but that every reader built the same way, and its description said a person got an error that nobody had run. **A chosen behavior called a bug**: the other changed what a function listed and rewrote the existing assertion that said otherwise; a third did the same more narrowly, to a tool that is kept as Kilo Code defines it, after its judge had read Kilo's identical lines and accepted all the same. And **a fault that never reaches the outside**: a fourth fixed how a free name is found among names longer than the project ever stores, with an end-to-end test that passed with and without the fix.

So the team's prompts ([`prompts/littlewhale/agents/self-improvement/`](../../prompts/littlewhale/agents/self-improvement/)) now hold each stage to what a maintainer would ask, and prefer publishing nothing:

- **Idea Scout** looks for a bug only, in the files that read values from outside. A finding needs four things: seen, explained by its line, shown to arrive past what stands before the function (a table says what stands before each kind of value), and a harm that was itself seen. It follows the wrong result forward through its callers: a value that looks odd but is read the same way everywhere harms nobody. A missing test is no longer a finding.
- **Idea Judge** asks the same questions in order and rejects at the first no; it also checks that the behavior is not intended (an existing assertion, the README; for a file ported from another project it compares the original under `vendor/` and rejects when that does the same), that the fix is right for the values that work today, and that it covers every place with the same fault. When in doubt it rejects.
- **TDD Coder** writes in the log only what is true and was checked, and never changes a line of an existing test: an existing assertion that fails says the old behavior was chosen, and it stops.
- **QA Tester** reviews as the maintainer and has a third verdict, `DISCARD`, for a change not worth a reviewer's time. Its end-to-end test became the proof of harm: it meets the problem through the server's HTTP API or the engine's API, and with the fix taken out both it and the unit test must fail. A fault it cannot show from outside is discarded, which turns the question a small model judges worst (can this value arrive?) into an experiment.
- **Improvement Coordinator** makes five scout attempts, all for a bug; runs the changed end-to-end tests and `npm test` itself and publishes only when none fails, `git diff` shows no line of an existing test removed or rewritten, and the change touches an end-to-end test file; names the files in each specialist's launch prompt; and, when a specialist says a file is missing, lists the folder and launches it once more if the file is there (a coder had answered "no proposal found" without a single tool call).

The first pull request made under all of these rules, the fifteenth, was a real fix and was merged. Its tests were not: they wrote into the repository's `prompts/` folder, and its end-to-end test started a server on the default home folder, so the coder and QA are now told that a test touches nothing that is not its own.

The agents' descriptions, the QA Tester's step budget (100, notice at 12), and the guide page follow. No engine or Web code changed: the bar is in the items, where a user's copy can move it.
