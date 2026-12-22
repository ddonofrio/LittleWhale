# The commits of a run in a git checkout

Under the sandbox git cannot read the person's `~/.gitconfig`, and a command's home is the environment's own, so a run's agents had no git identity in a real repository. Git then refused the commit or, on a Mac, made an author up from the system's user and host names. Boards did not have this problem: their messages name the author and their harnesses the committer.

- [`web/git-identity.mjs`](../../web/git-identity.mjs) now holds what boards and runs share: LittleWhale's identity, the person's as git has it in a folder (`personOf`, moved from `board-workspaces.mjs`), and the variables of an author and a committer. `runIdentity` applies them to a run whose folder is in a git checkout: the person is the author and LittleWhale the committer, as this repository's commit attribution says.
- [`run-nodes.mjs`](../../web/run-nodes.mjs) asks for it each time a harness opens and passes the variables in the new `environment.variables` of `engine.open`, which the [process-environment](../../engine/features/process-environment/README.md) feature gives every command. Only the name and the email cross into the sandbox.
- With no identity, no name is invented: `user.useConfigOnly` makes git refuse with its own message, and the run's journal says what to set.
- `GIT_AUTHOR_*` had been taken for a credential, because of the `AUTH` in it, and dropped from `extraEnv`; it passes now.
- A board's run is left as it was, since the author of its commits is whoever had the ticket's idea, not always the person. A training's run gets no identity, so that the person's name does not reach what a training keeps.
- No trailer is added: a project's own instructions ask for one or do not.

Tests: [`git-identity.test.mjs`](../../web/tests/git-identity.test.mjs), [`runs-engine.test.mjs`](../../web/tests/runs-engine.test.mjs), [`rule.test.mjs`](../../engine/features/process-environment/rule.test.mjs), and end to end [`run-commits.e2e.mjs`](../../web/tests/e2e/run-commits.e2e.mjs) and [`environment.e2e.mjs`](../../engine/features/process-environment/e2e/environment.e2e.mjs).
