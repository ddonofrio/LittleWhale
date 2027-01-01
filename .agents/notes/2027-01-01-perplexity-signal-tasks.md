# The perplexity experiment takes its task by a code

Every run of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) asked for Pong, and nothing in a recording said which task it had. The maintainer asked what the token values show on other programs, obvious ones and hard ones, and the design of that stage (`play-stage.md` of SIGNAL-01 in LWIE's journal) fixed sixteen more.

[`tasks/`](../../experiments/perplexity-signal/tasks/README.md) was added with all seventeen as data: code, prompt, expected file, language, and the check that decides a run. A test holds the SHA-256 of each prompt.

The launcher's `--task` took the text of the prompt and now takes a code, `pong` unless given; a free text is refused, since no check could decide its run. The manifest has the task under `task`, and each `run.json` has its code and the expected file. For `pong` the launcher sends what it sent before, byte for byte, and the manifest's `settings` are the same. The dry model still writes its `pong.html` whatever the task.

The scripts that decide the runs of the new tasks, and an analysis that reads files other than `pong.html`, were left for later changes.
