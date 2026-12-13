# AGENTS.md

LittleWhale builds and runs agentic workflows whose nodes are whole agent harnesses, for small models first and large ones too ([README](README.md)). It reuses code from other open-source projects, kept as vendored trees under `vendor/`, and adds its own code at the repository root.

## Standing orders

- **Log every development** in the [development log](.agents/notes/README.md): one entry per change that alters behavior, structure, or tooling, in the same commit.
- **Keep the user guide current.** A change that alters what a user sees or does (a view, a form field, a button, a default, a preset, an option group, a tool family, a file LittleWhale writes) updates the matching page of the [user guide](docs/README.md) in the same commit. [Maintaining this guide](docs/README.md#maintaining-this-guide) says which page covers what.
- **One change per pull request, made as [DEVELOPMENT.md](DEVELOPMENT.md) says:** test first, with its documentation and log entry, under a title that says what the change does and a description with Problem, Change, Tests, and Notes.
- **Version frozen at `1.0.0`:** no version bumps, release tags, or upgrade guides until the maintainer starts SemVer releases.
- **English only** for code, comments, documentation, records, and UI copy.
- **Licenses stay with their code.** LittleWhale's own code is AGPL-3.0 ([LICENSE](LICENSE)). Each vendored tree keeps its own license file and notices; never relicense or strip them.

## Commit attribution

A commit is authored by the person who asked for the change, and every agent that worked on it adds its commit trailer. Use the person's configured Git identity; when the repository has none, use the name and email of that person's earlier commits (`git log`), never an agent's. Use the agent's Git author only for a commit no person asked for, such as one made by an unattended agent.

| Agent | Git author (no person asked) | Commit trailer |
| --- | --- | --- |
| Codex | `Codex <codex@openai.com>` | `Co-authored-by: Codex <codex@openai.com>` |
| Claude | `Claude <noreply@anthropic.com>` | `Co-authored-by: Claude <noreply@anthropic.com>` |
| Kilo Code | `Kilo Code <240665456+kiloconnect[bot]@users.noreply.github.com>` | `Co-authored-by: Kilo Code <240665456+kiloconnect[bot]@users.noreply.github.com>` |
| GitHub Copilot | `Copilot <198982749+Copilot@users.noreply.github.com>` | `Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>` |
| Cursor | `Cursor Agent <cursoragent@cursor.com>` | `Co-authored-by: Cursor <cursoragent@cursor.com>` |
| DeepSeek Harness | `DeepSeek Harness <288162816+deepseek-harness@users.noreply.github.com>` | `Co-authored-by: DeepSeek Harness <288162816+deepseek-harness@users.noreply.github.com>` |
| LittleWhale's own agents, such as the teams of the [Self-Improvement](docs/self-improvement.md) board | `LittleWhale <agent@littlewhale.invalid>` | `Co-authored-by: LittleWhale <agent@littlewhale.invalid>` |


Place the trailers after a blank line at the end of the commit message. Preserve the trailers when preparing a squash commit.

## Repository layout

```
vendor/
  deepseek/    DeepSeek Harness monorepo (MIT): the agent runtime, Host, Web client, Desktop app, SDKs
  unsloth/     Unsloth Studio files (AGPL-3.0; Unsloth core is Apache-2.0): recommended sampling settings per model, and the source of its chat and agent harness, for reference
  kilo/        Kilo Code runtime source (MIT), for reference
prompts/       prompt library shown in the Web interface; prompts/vendor holds verbatim copies of other projects' prompts, each folder with its license; prompts/littlewhale holds LittleWhale's own
agents/        predefined agents shown in the Web interface; agents/littlewhale holds LittleWhale's own, one subfolder per group, such as the Workflow Wizard and Little Coder
swarms/        predefined swarms, in swarms/littlewhale
harnesses/     predefined harnesses, in harnesses/littlewhale
workflows/     predefined workflows, in workflows/littlewhale, such as the Workflow Wizard's, Little Coder's, and the Kanban boards' teams'
boards/        predefined Kanban boards, in boards/littlewhale, and in boards/littlewhale/rules the rules a project with none of its own is given
tools/         tool library shown in the Web interface, one tool per job; tools/vendor holds the tools kept as other projects define them, by category, each folder with its license; tools/littlewhale holds LittleWhale's own and merged ones; tools/consolidation.json records what became of the others
engine/        Little Whale Harness, the engine that runs a harness; start at engine/README.md, follow engine/docs/contributing.md when changing it, and run `npm run docs` after changing a feature or a tool (it writes engine/docs/options.md and tools.md)
docs/          the user guide: how to use LittleWhale from the Web interface (see the standing order above)
DEVELOPMENT.md how a change and its pull request are made, for people and agents alike
web/           the Web interface, whose runs work on the engine; `npm test` at the root runs its tests and the engine's unit tests, `npm run test:e2e` the engine's end-to-end tests and the Web's, in web/tests/e2e
.agents/
  notes/       development log of LittleWhale
  skills/      agent skills; entries linking into vendor/deepseek/.agents/skills expose the DeepSeek skills
.claude/       Claude Code entry point (skills -> ../.agents/skills)
```

LittleWhale's own packages and applications will live at the root, next to `vendor/`, and consume the vendored workspaces as dependencies.

## Working inside a vendored tree

A vendored tree is a self-contained project: run its commands from its own directory, and follow its own instructions. For `vendor/deepseek`:

```sh
cd vendor/deepseek
pnpm install          # node ^24.22.3 || >=26.13.1
pnpm run build
pnpm dsh web
```

Before changing code in `vendor/deepseek`, read [vendor/deepseek/AGENTS.md](vendor/deepseek/AGENTS.md). Its rules, conventions, gates, and paths are relative to `vendor/deepseek`, except the development log, which is this repository's [.agents/notes](.agents/notes/README.md).

## Editing these instructions

`CLAUDE.md` symlinks `AGENTS.md`; edit the real file. Keep each rule self-contained and link the vendored instructions instead of restating them.
