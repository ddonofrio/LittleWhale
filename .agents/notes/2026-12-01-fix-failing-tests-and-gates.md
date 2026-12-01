# Fix failing tests and gates after the DeepSeek cleanup

The full unit suite and the hygiene gates were run on Node 24 as a non-root user, and every failure that came from the code was fixed.

- Caused by the cleanup: `rescope-vendor` still listed the deleted analytics files, `package-dependency-policy` still allowed exports only `deepseek-chat-import` used, and `windows-update-publisher.spec.ts` built a production config without `DOWNLOAD_PROD_ORIGIN`.
- Predated the cleanup:
  - `packaged-runtime-verification.spec.ts` built an invalid build version for the stable `1.0.0` product and paid a cold import inside its first case. It now uses `desktopBuildVersionPrefix` and static imports.
  - `oxlint-contract.spec.ts` expected the deprecation link to point at the old `.agents/notes/implemented` path.
  - `release/pack.spec.ts` let `pnpm exec` install the fixture and run its lifecycle hooks; the gate now disables `verify-deps-before-run`.
  - `doc-typecheck.spec.ts` ran four TypeScript compilations inside the default 5-second budget and now has 60 seconds.
  - The Windows executable resolution case in `spawn-runner.spec.ts` read the host's `NoDefaultCurrentDirectoryInExePath`; it now clears it for the case.
  - `rescope-vendor --check` reported residue in decisions that name the `cordis` preset id and in two fixtures that build scoped paths; those files are now listed as product data.
  - `@deepseek-ai/dsh-llm` exported the value `STREAM_IDLE_TIMEOUT_CODE` from its plugin entry. `llm-retry` now compares against the typed literal, as `llm-pi-ai` already did.
  - Three `as unknown as` casts were replaced with typed values, and the no-unknown-casts baseline was pruned.
- Environment-only failures in the cloud container were checked rather than changed: as root, permission and sandbox tests cannot see denials; without bubblewrap, sandbox tests have no backend; without `ssh` or with an HTTPS proxy, Git transport tests misclassify failures. All of them pass as a non-root user with bubblewrap and `ssh`. The two IPv6 loopback tests (`mcp-client` OAuth and `llm-mock-server`) need `::1`, which the container lacks.
