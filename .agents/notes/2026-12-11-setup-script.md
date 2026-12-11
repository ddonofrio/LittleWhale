# Added `npm run setup` to build DeepSeek Harness

Added a `setup` script to the root [`package.json`](../../package.json) that builds the vendored DeepSeek Harness (`pnpm install` and `pnpm run build:artifacts` in `vendor/deepseek`). It works from any folder of the repository, where the previous command worked only from the root.

The build command had been written out in eight places. The [README](../../README.md), the user guide's [quick start](../../docs/quick-start.md) and [troubleshooting](../../docs/troubleshooting.md), the [Web](../../web/README.md) and [engine](../../engine/README.md) READMEs, and the engine's [testing](../../engine/docs/testing.md) and [manual tests](../../engine/docs/manual-tests.md) pages now name the script instead. The engine's `RUNTIME_UNAVAILABLE` error ([`engine/index.mjs`](../../engine/index.mjs)) names it too when the vendored copy is not built, and still gives the pnpm commands when `createEngine` is pointed at another folder.
