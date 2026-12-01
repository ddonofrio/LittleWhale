# Move the DeepSeek Harness codebase into vendor/deepseek

The repository root now belongs to LittleWhale, the agent harness for small models, and the DeepSeek Harness monorepo moved under [`vendor/deepseek`](../../vendor/deepseek/README.md). Code from other projects, such as Unsloth, will sit beside it under `vendor/`, and LittleWhale's own code will live at the root.

- Moved every tracked file except the agent documentation into `vendor/deepseek/` with history-preserving renames. The workspace there is unchanged and self-contained: run `pnpm install`, `pnpm run build`, and `pnpm dsh web` from that directory. The upstream Cordis vendor tree is now `vendor/deepseek/vendor/`, and CI moved to `vendor/deepseek/.github/`.
- Kept the development log at the root in `.agents/notes/`, so it covers the whole project. The agent skills moved to `vendor/deepseek/.agents/skills/`; the root `.agents/skills/` entries and `.claude/skills` link to them.
- Added a root [`AGENTS.md`](../../AGENTS.md) (with `CLAUDE.md` linking to it) carrying the standing orders, and pointed [`vendor/deepseek/AGENTS.md`](../../vendor/deepseek/AGENTS.md) back to it.
- Kept the Git hooks working from the Git root: the root `lefthook.yml` extends `vendor/deepseek/lefthook.yml`, whose jobs run from that workspace through [`scripts/git-hook-env.sh`](../../vendor/deepseek/scripts/git-hook-env.sh), which fixes the root-relative paths Git hands to hooks. `pnpm install` in `vendor/deepseek` installs them. The staged provider-data check, the vendor manifest guard, the expected-filenames check, and `verify-concrete-terms` now resolve paths from the workspace instead of the Git root.
- Licensed LittleWhale under the AGPL-3.0 ([`LICENSE`](../../LICENSE)), Copyright Diego Lucio D'Onofrio. Each vendored directory keeps its own license; `vendor/deepseek` stays MIT, Copyright DeepSeek.
- Wrote a new root [`README.md`](../../README.md) describing LittleWhale, and cut `vendor/deepseek/README.md` down to a guide for finding things in that codebase.

Left for later: `scripts/change-scope.ts` still reports paths from the Git root. Package names keep the `@deepseek-ai/dsh-*` scope and the CLI keeps the `dsh` command. The CI workflows under `vendor/deepseek/.github/` are not picked up by GitHub until a root workflow runs them.
