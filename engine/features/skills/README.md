# skills

## What it does

Skills, and the slash commands a user types.

- **Skills** are folders of instructions (`<name>/SKILL.md`, or a flat `<name>.md`, with `name` and `description` in YAML front matter) that an agent loads when a task fits one. The engine reads them from ordered folders, the user's home among them; an agent never reads those folders itself, only what the skill tool returns.
- **The catalog**: each agent that has the [`skill`](../../tools/skills/README.md) tool is told, in its system prompt, one line per skill, within a byte budget, in its prompt style's wording.
- **Loading**: the `skill` tool returns a skill a page at a time, or another file of its folder. A user's `@skill-name` loads a skill before the model answers. `/skill-name` loads it into the turn.
- **Slash commands**: a message that starts with `/name` runs a control command (`/compact`, `/plan`, `/goal`, `/permission`), a command file, or a skill; any other `/name` stays a prompt. [api.md](../../docs/api.md#slash-commands) lists them for clients.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `skillsEnabled` (per agent) | toggle | on | on | on | on |
| `skillRoots` | list of folders | `<home>/skills`, `~/.agents/skills`, `.agents/skills` | `.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills` | `~/.claude/skills`, `~/.agents/skills`, `.claude/skills`, `.agents/skills` | `~/.agents/skills`, `~/.claude/skills` |
| `skillDuplicateRule` (advanced) | `first-wins` \| `last-wins` | first-wins | first-wins | last-wins | first-wins |
| `skillCatalogBytes` (per agent) | number 0–65536, no limit; 0 automatic | 0 | no limit | no limit | 0 |
| `skillCatalogPlacement` (advanced) | `system-prompt` \| `tool-guidance` | system-prompt | system-prompt | system-prompt | tool-guidance |
| `skillLoadPageChars` | number 1000–100000, no limit | 8000 | no limit | no limit | 8000 |
| `skillMentions` (per agent) | toggle | on | off | off | on |
| `skillMentionBudgetBytes` (per agent, advanced) | number 0–262144 | 16000 | 32000 | 32000 | 32000 |
| `skillCreate` (per agent) | toggle | off | off | off | on |
| `remoteSkillSources` (advanced) | list of addresses | none | none | none | none |
| `templateCommands` | toggle | on | off | on | off |
| `commandDirs` | list of folders | `<home>/commands` | none | `.kilo/command`, `.kilocode/command`, `~/.config/kilo/command` | none |
| `commandShell` (advanced) | toggle | off | off | on | off |
| `skillsAsCommands` | toggle | on | on | on | off |

In a folder, `~` is the user's home, `<home>` the engine's home, and a relative path is inside the environment folder. Automatic catalog size is 1536 bytes for a model whose id gives a size under the tool-guidance feature's `compactBelowParamsB` (9 by default), 4096 otherwise. A mention budget is also capped at twice the model's context window in tokens.

```js
options: { skills: { skillRoots: ["<home>/skills", ".agents/skills"], skillMentions: true, commandDirs: ["<home>/commands"] } }
```

### The catalog

Its wording is the agent's `promptStyle` (system-prompt-assembly): LittleWhale's short header and `- name: description` lines; DeepSeek Harness's `<available_skills>` list; Kilo Code's `<available_skills>` XML; Unsloth Studio's header and lines. A catalog past its budget ends with `- N more enabled skills not listed; mention one as @skill-name.` A skill without a description is left out of it and still loads.

### Mentions

`@pdf-tools` in a user's message (not in code, a block quote, or quotation marks) adds, after the message, `[LittleWhale loaded Agent Skill @pdf-tools · SKILL.md]`, a line on tool gates, the whole SKILL.md, and `[End Agent Skill @pdf-tools]` (`Unsloth` in Unsloth Studio's wording). A skill is loaded once per conversation; `@john`, which names no skill, changes nothing. A skill past the budget left is not loaded, and the model reads `Skill @pdf-tools not loaded: Complete SKILL.md exceeds this thread's skill context budget; shorten the skill or increase context.` Under the `ask` permission mode (permission-modes) the user is asked first; a refusal adds `Skill @pdf-tools not loaded: approval was denied, expired, or cancelled.`

### Commands

| Message | Effect |
|---|---|
| `/compact` | The compact command (compaction-triggers), once the turn, left empty, ends. No user message enters the history and no model is called |
| `/plan [text]`, `/plan off` | The plan-mode command |
| `/goal`, `/goal pause` \| `resume` \| `clear`, `/goal <objective>` | The goal command |
| `/permission <mode>` | The permission-mode command |
| `/name args` with `name.md` in a command folder | The file's text, with `$ARGUMENTS` (the whole input), `$1`…`$N` (the highest takes the rest), or, without placeholders, the input after a blank line. With `commandShell`, `` !`cmd` `` is replaced by its output when the file is outside the environment. Front matter `subtask: true` (with `agent:`) runs it in a subagent (subagents feature) and the lead reads its answer |
| `/name` naming a skill | The skill's `<skill_content>` block joins the turn, after the message |
| any other `/name` | Stays a prompt, as written |

A control command whose feature is not mounted is not one. The user is told a control command's outcome as a `notice` (`feature: "skills"`). The node command `commands` (answered by [`root.mjs`](root.mjs), from `commandList` and `commandFiles` in [`commands.mjs`](commands.mjs)) lists for a client the control commands the node answers, the command files, and the skills, with the harness's values for every agent.

Behaviors: `first-wins-shadowed`, `catalog-overflow`, `catalog-undescribed`, `resource-not-found`, `page-continuation`, `mention-loads`, `mention-unknown`, `mention-in-code`, `mention-once`, `mention-over-budget`, `mention-approval`, `allowed-tools-informational`, `create-listed`, `create-no-overwrite`, `edit-refreshes`, `scripts-copied`, `compact-command`, `control-commands`, `template-arguments`, `template-positional`, `template-append`, `template-subtask`, `unknown-command-prompt`, `skill-command`, and `live-skill` (live).

## How it works

- [`discovery.mjs`](discovery.mjs) reads the folders in order each time it is called, checks each SKILL.md as Unsloth Studio does (name, its folder, description, `allowed-tools`, size), and applies the duplicate rule. Nothing is cached, so a skill created or edited shows at the next step.
- [`catalog.mjs`](catalog.mjs) words and cuts the catalog; [`mentions.mjs`](mentions.mjs) finds mentions and frames loaded skills; [`loading.mjs`](loading.mjs) pages a skill, reads its files, lists them when one is missing, and copies a skill's files into `<environment>/.littlewhale/skills/<name>` when its folder is outside the environment, so the agent's own tools reach its scripts; [`commands.mjs`](commands.mjs) parses and expands commands; [`remote.mjs`](remote.mjs) downloads remote sources.
- [`plugin.mjs`](plugin.mjs), in each agent's preset, registers the catalog as the `skills` section (system-prompt-assembly's `registerSection`) or, under `tool-guidance`, as `littlewhale:skills-guidance` at order 960, in the tool-guidance slot. On `agent/pre-step` it reads the step's user messages: a control command's message leaves the step (an empty first step ends the turn without a model call) and the command runs through `littlewhale.commandOf(name)`; a command file's text replaces the message's text, keeping its id so the send still gets its answer; a skill's block and mention blocks are added after it. Commands are recorded as `plugin:littlewhale/skills`.
- [`root.mjs`](root.mjs), at the root, downloads `remoteSkillSources` into `<home>/skills-cache/<hash>` when the node starts (at most 15 seconds), and tells the client of hidden skills, unreadable ones, and failed sources.
- [`config.mjs`](config.mjs) reads the options for one agent; the skills tool family reads them too, so the tools work with this feature unmounted.

## What it took from which project

- **Unsloth Studio** (AGPL-3.0, commit 2453070): skill validation and discovery (`core/inference/skills.py`), the catalog's line format, budget, header, and overflow line, pages and the missing-file listing, and mentions with their masking, block, budget, and texts (`core/inference/skill_mentions.py`). Its `read_skill` is named `skill` in its texts.
- **DeepSeek Harness** (MIT): the flat `<name>.md` form, the folder order of its `deepseek` preset, its catalog wording, the `<skill_content>` block (`packages/skill`), the `/name` invocation, and the command-line syntax (`packages/interaction/commands`).
- **Kilo Code** (MIT, commit 7c44bcc): the later-wins rule and folder order of its preset, its catalog XML, unlisted skills without a description (`packages/opencode/src/skill`), template commands with `$N`, `$ARGUMENTS`, `` !`cmd` ``, and `subtask` (`session/prompt.ts`), and remote sources (`skill/discovery.ts`).

## Limits

- DeepSeek Harness assembles the system prompt before a step's messages are claimed, so a mentioned skill comes as a message after the user's, not at the end of the system message as in Unsloth Studio; it stays in the history, so later requests carry it, until a compaction drops it.
- DeepSeek Harness's `skill-filesystem` and `tool-skill` are not mounted: their catalog has no budget or placement and their tool no pages or file reads. Their output block is kept.
- The front matter parser reads the YAML skills use (scalars, quoted values, `|` and `>` blocks, one level of lists and mappings), not all of YAML.
- MCP prompts are not commands: DeepSeek Harness's MCP client does not support prompts.
- A command file's `model` is read and not used; a subtask runs on the subagent's own model.
- A shell command in a command file runs without asking (as Kilo Code runs it), in the environment folder, for files outside the environment only.
