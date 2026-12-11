# Add file history, edit feedback, lifecycle hooks, and the project workspace to the engine

Four features of [Little Whale Harness](../../engine/README.md) about what agents do to files.

- [`file-history-revert`](../../engine/features/file-history-revert/README.md) records every file an agent's tools change, per tool call, step, or turn, in the engine's home, outside the environment's folder. A client lists a turn's changes, reads their diff, and undoes them through the `file-changes`, `file-diff`, and `file-revert` commands ([`api.md`](../../engine/docs/api.md), "File history"). A revert restores the files and branches the conversation into a new session holding the turns before it; the host follows with a `lead-session` event.
- [`edit-feedback`](../../engine/features/edit-feedback/README.md) runs a formatter after a write, an edit, or a patch, and adds the language server's errors to the tool's result, so a model sees its own mistake at once. It keeps a small language-server client of its own, since DeepSeek Harness's ignores the diagnostics a server pushes.
- [`lifecycle-hooks`](../../engine/features/lifecycle-hooks/README.md) runs commands a user attaches to moments of a run, on DeepSeek Harness's hook plugins. Folders of custom tools and extra plugins are not offered: an agent's tools are fixed when its definition is compiled, and a plugin would run code the definition never named.
- [`project-workspace`](../../engine/features/project-workspace/README.md) holds the working folder (a `working-directory` command) and whether an agent may enter a worktree.
