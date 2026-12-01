# Remove DeepSeek-internal CI documentation

Documentation no longer describes DeepSeek's runner pools or links to its internal wiki.

- Deleted the process decisions that only covered the in-house and Blacksmith runner pools: the CI failover runbook, the Blacksmith failover leg, and the Windows Python runtime runner choice. The serial-reference and native Windows CI decisions were rewritten for GitHub-hosted runners, and the build-split decision dropped the deleted preview workflow and workflow specs.
- `docs/development.md`, `docs/testing.md`, `apps/web/tests/README.md` and the CI flake-diagnosis reference no longer describe the self-hosted pools.
- The desktop close-shortcut decision no longer links to the internal Feishu PRD.
- Kept the `dsh-cua-macos-signing` and `dsh-ci-test-reliability` skills after review: the first manages a developer's local signing identity for Computer Use builds, and the second is general test-isolation guidance that other skills and docs rely on. Neither depends on DeepSeek infrastructure.
- Historical bug-fix and testing decisions that mention failures on the former self-hosted lanes were left as records.
