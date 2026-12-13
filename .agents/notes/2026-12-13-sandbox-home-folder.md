# A home folder of its own for commands under the allowlist

Under the `allowlist` child environment of [process-environment](../../engine/features/process-environment/README.md), a command's HOME was the environment folder itself, and programs littered the project's root with their own files. After an agent ran `npm test` and a few commands in a checkout of LittleWhale, `git status --short` in the environment showed

```
?? .littlewhale/
?? .npm/
?? Library/
```

`.npm/` and `Library/` are npm's cache and macOS's per-user folders, made because HOME was the project root. An agent reviewing its change saw files it did not make, and a tool that publishes the working folder's changes (the pull-requests family runs `git add -A`, leaving out `.littlewhale`) would have published them.

- HOME under `allowlist` is now `<environment>/.littlewhale/home`, inside the engine's own folder beside TMPDIR's `.littlewhale/tmp` ([`rule.mjs`](../../engine/features/process-environment/rule.mjs) `PRIVATE_HOME`, `privateHomeOf`). The plugin makes it (mode 0700) before each launch that needs it, so a local MCP server launched with the same environment gets it too. `scrubbed-parent` keeps the parent's HOME. The OS sandbox's profiles needed no change: the folder is inside the environment, which they already let a command read and write.
- The choice's label is now "A short list, with a home of its own", and its help, the behavior `allowlist-home`, the READMEs of process-environment, os-sandbox, and the code family, the mcp behavior's text, and [Harnesses](../../docs/harnesses.md) say where HOME is and why.
- Tests: the rule's unit test; the `allowlist-home` end-to-end test now checks that a file a program writes to `~` lands in the home folder, that the folder has mode 0700, and that the environment's root holds nothing new but `.littlewhale`; a new one runs `git init`, a commit with the identity on the command line, `git config --global`, and `git status` under OS isolation and the narrow read scope, and finds `.gitconfig` in the home folder and only `.littlewhale/` in the status. The tests of the code family, lifecycle hooks, and mcp that asserted HOME was the environment folder now assert the new one.
