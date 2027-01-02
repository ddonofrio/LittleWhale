# AGENTS.md

LittleWhale builds and runs agentic workflows whose nodes are whole agent harnesses, for small models first and large ones too ([README](README.md)). It reuses code from other open-source projects, kept as vendored trees under `vendor/`, and adds its own code at the repository root.

## Standing orders

- **Log every development** in the [development log](.agents/notes/README.md): one entry per change that alters behavior, structure, or tooling, in the same commit.
- **Keep the user guide current.** A change that alters what a user sees or does (a view, a form field, a button, a default, a preset, an option group, a tool family, a file LittleWhale writes) updates the matching page of the [user guide](docs/README.md) in the same commit. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) says which page covers what.
- **One change per pull request, made as [DEVELOPMENT.md](DEVELOPMENT.md) says:** test first, with its documentation and log entry, under a title that says what the change does and a description with Problem, Change, Tests, and Notes.
- **Keep the documentation a tree:** each folder's README is linked from the README above it, and the rules for changing a folder's code are in the `DEVELOPMENT.md` beside its README. A change that adds, moves, or renames a folder, or changes how its code is developed, keeps it so ([How the repository is documented](DEVELOPMENT.md#how-the-repository-is-documented)).
- **Read [the maxims](docs/maxims.md) first** when you create or change an agent, a swarm, a harness, a workflow, a board, a prompt, or a tool's description.
- **Version frozen at `1.0.0`:** no version bumps, release tags, or upgrade guides until Diego starts SemVer releases.
- **No backward compatibility until then.** While the version is frozen, a change keeps nothing compatible with what an earlier state of the code saved or accepted: no migration, no reading of an old format or of an absent field, no alias kept for an old name, and no test of one. Write the change as if the past did not exist; saved data is reset, not converted.
- **Never quote Diego.** No file, commit message, issue, pull request, or comment quotes, translates, paraphrases, or recounts what he said, asked, ordered, or decided, nor when. Write the rule or the decision itself and its technical reason. Never call him "maintainer": where a person has to be named, use the name.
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

Start at the [README](README.md); each folder's README lists the folders under it.

- [`docs/`](docs/README.md): the user guide; for using LittleWhale, and for the page a change users see must update.
- [`engine/`](engine/README.md): Little Whale Harness, the engine that runs a harness; for how a harness runs. Its [DEVELOPMENT.md](engine/DEVELOPMENT.md) covers changing it, `npm run docs` included.
- [`web/`](web/README.md): the Web interface and its server; for the desktop, its views, and the HTTP API.
- [`tools/`](tools/README.md): the tool library, one tool per job; for what a model is told about a tool.
- [`prompts/`](prompts/README.md): the prompt library, LittleWhale's own and other projects' copies; for what an agent or a tool tells a model.
- [`agents/`](agents/README.md): the predefined agents, such as the Workflow Wizard and Mini Coder; to add or change one.
- [`swarms/`](swarms/README.md): the predefined swarms, which group agents; to add or change one.
- [`harnesses/`](harnesses/README.md): the predefined harnesses, presets with changes; to add or change one.
- [`workflows/`](workflows/README.md): the predefined workflows, harnesses on a canvas; to add or change one.
- [`boards/`](boards/README.md): the predefined Kanban boards and a project's default rules; to add or change one.
- [`trainings/`](trainings/README.md): the predefined trainings of Agent training, each a set-up with no model chosen; to add or change one.
- [`problem-sets/`](problem-sets/README.md): the problem sets Agent training runs an agent on, and their base structure; to make or change one.
- [`references/`](references/README.md): the reference library of Agent training, LittleWhale's own yardsticks; to read or refresh one, as its [DEVELOPMENT.md](references/DEVELOPMENT.md) says.
- [`experiments/perplexity-signal/`](experiments/perplexity-signal/README.md): a research experiment that records a model's uncertainty about each token while an agent works, and analyses the recordings; LittleWhale itself does not use it. Its [DEVELOPMENT.md](experiments/perplexity-signal/DEVELOPMENT.md) covers changing it.
- [`vendor/deepseek/`](vendor/deepseek/README.md), [`vendor/kilo/`](vendor/kilo/VENDORED.md), [`vendor/unsloth/`](vendor/unsloth/VENDORED.md): DeepSeek Harness, the runtime underneath, changed only by its own rules (see below); Kilo Code's and Unsloth Studio's sources, to check how they behave.
- [`.agents/`](.agents/README.md): the development log and the agent skills; for the log entry a change needs.
- `.claude/`: Claude Code's entry point; `skills` links to `.agents/skills`.

The rules for changing a folder's code are in the `DEVELOPMENT.md` beside its README; [DEVELOPMENT.md](DEVELOPMENT.md) at the root says how a change and its pull request are made.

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
