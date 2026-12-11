# AGENTS.md

LittleWhale is an agent harness for small models. It reuses code from other open-source projects, kept as vendored trees under `vendor/`, and adds its own code at the repository root.

## Standing orders

- **Log every development** in the [development log](.agents/notes/README.md): one entry per change that alters behavior, structure, or tooling, in the same commit.
- **Version frozen at `1.0.0`:** no version bumps, release tags, or upgrade guides until the maintainer starts SemVer releases.
- **English only** for code, comments, documentation, records, and UI copy.
- **Licenses stay with their code.** LittleWhale's own code is AGPL-3.0 ([LICENSE](LICENSE)). Each vendored tree keeps its own license file and notices; never relicense or strip them.

## Commit attribution

For a change implemented and committed by an agent, use the Git author listed for that agent. When an agent contributes to a commit attributed to someone else, include its commit trailer.

| Agent | Git author | Commit trailer |
| --- | --- | --- |
| Codex | `Codex <codex@openai.com>` | `Co-authored-by: Codex <codex@openai.com>` |
| Claude | `Claude <noreply@anthropic.com>` | `Co-authored-by: Claude <noreply@anthropic.com>` |
| Kilo Code | `Kilo Code <240665456+kiloconnect[bot]@users.noreply.github.com>` | `Co-authored-by: Kilo Code <240665456+kiloconnect[bot]@users.noreply.github.com>` |
| GitHub Copilot | `Copilot <198982749+Copilot@users.noreply.github.com>` | `Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>` |
| Cursor | `Cursor Agent <cursoragent@cursor.com>` | `Co-authored-by: Cursor <cursoragent@cursor.com>` |


Place the trailers after a blank line at the end of the commit message. Preserve the trailers when preparing a squash commit.

## Repository layout

```
vendor/
  deepseek/    DeepSeek Harness monorepo (MIT): the agent runtime, Host, Web client, Desktop app, SDKs
  unsloth/     Unsloth Studio files (AGPL-3.0; Unsloth core is Apache-2.0): recommended sampling settings per model
prompts/       prompt library shown in the Web interface; prompts/vendor holds verbatim copies of other projects' prompts, each folder with its license; prompts/littlewhale holds LittleWhale's own
agents/        predefined agents shown in the Web interface; agents/littlewhale holds LittleWhale's own, such as the Workflow Wizard
swarms/        predefined swarms, in swarms/littlewhale
harnesses/     predefined harnesses, in harnesses/littlewhale
workflows/     predefined workflows, in workflows/littlewhale, such as the Workflow Wizard's
tools/         tool library shown in the Web interface; tools/vendor describes other projects' tools by category, each folder with its license; tools/littlewhale holds LittleWhale's own
web/           the Web interface; `npm test` at the root runs its tests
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
