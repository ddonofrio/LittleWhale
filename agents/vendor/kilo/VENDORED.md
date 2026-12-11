# Vendored: Kilo Code's agents, as LittleWhale models them

The agents, swarms, harnesses, and workflows under `agents/vendor/kilo`, `swarms/vendor/kilo`, `harnesses/vendor/kilo`, and `workflows/vendor/kilo` reproduce Kilo Code's built-in agents at commit `7c44bcc13dec1b7e04470da33e66284eaa30c6f9`, as vendored in `vendor/kilo`, with their default configuration. Kilo Code is MIT-licensed ([LICENSE](LICENSE)); the agents' descriptions for agents are Kilo Code's own text. Paths below are relative to `vendor/kilo/packages/opencode/src` unless they start with a LittleWhale folder.

## How Kilo Code's agents map

A Kilo Code agent is a prompt, a mode (`primary`, `subagent`), and a permission ruleset (`agent/agent.ts`, `kilocode/agent/index.ts`). In LittleWhale the prompt is the **agent's**, the tools its ruleset leaves visible are the agent's tools, who launches whom is the **swarm's**, and the mode and the rest of the ruleset (command and path rules) are the **harness's**, per agent, over the engine's `kilo` preset. Kilo Code switches a session's primary agent with Tab; a LittleWhale session keeps its agent, so each primary agent has its own swarm, harness, and workflow.

| Agent | Mode | Prompt | Tools | Rules of its own (harness) |
|---|---|---|---|---|
| **Code** (`build`, renamed) | primary | none: `fallbackPrompt: per-model` gives Kilo Code's prompt for the model's family (`session/system.ts:46-94`) | every work tool; `subagent` (`task`) for General and Explore | the `kilo` preset's |
| **Plan** | primary | none, plus Kilo Code's plan reminders every turn (`planReminder: every-turn`) | reads, read-only shell, `exit_plan_mode` (`plan_exit`), `subagent` for Explore only (`general` denied, `index.ts:349-352`) | `readOnlyBash` (`index.ts:119-160`); plan mode on |
| **Ask** | primary | `prompt/ask.txt` (`agents/ask.md` › Prompt) | reads, read-only shell; no `subagent` (`task` denied) | `readOnlyBash` |
| **Debug** | primary | `prompt/debug.txt` | Code's | the `kilo` preset's |
| **Orchestrator** (deprecated in Kilo Code) | primary | `prompt/orchestrator.txt` | reads, `todo_write`, `subagent`; no shell, no edits (`index.ts:622-658`) | none needed |
| **General** | subagent | none: the model family's prompt | Code's, without `todo_write`, questions, or launching (`subagent_depth` 1) | the `kilo` preset's |
| **Explore** | subagent | `prompt/explore.txt` | reads, restricted shell | `exploreBash` (`index.ts:162-171`): `readOnlyBash` with `find` and `gh` refused |

Tool names are the library's for each Kilo Code tool, as [`tools/consolidation.json`](../../../tools/consolidation.json) records them: `task` is `subagent`, `todowrite` is `todo_write`, `question` and `suggest` are `ask_user_question`, `webfetch` is `web_fetch`, `board_read` and `board_post` are `memory_read` and `memory_write` (the swarm's episodic memory), `kilo_local_recall` is `session_search`, `background_process` is `job_*`, `cron_*` and the wake-ups are `schedule_*`, `goal` and `goal_report` are `*_goal`. `websearch` is offered by Kilo Code only on its own provider or behind a flag, so no agent has `web_search`.

The rules are Kilo Code's maps written as rules in order, as Kilo Code builds them: a key spread again keeps its first place, and the last matching rule wins. The `.env` guards (`envGuards`) are left out: the `kilo` preset's sensitive paths already ask about those files.

Left out: **Scout** and the **reference** agents (on only behind Kilo Code's experimental Scout flag), and the hidden **compaction**, **title**, and **summary** agents, which are background calls: their prompts are in `prompts/vendor/kilo/tasks` (`compaction.md`, `title.md`, `summary.md`), and the engine sends its own copies under the `kilo` preset.

## Swarms

One per primary agent, with the subagents it may launch: **Kilo Code** (Code, General, Explore), **Kilo Plan** (Plan, Explore), **Kilo Ask** (Ask), **Kilo Debug** (Debug, General, Explore), **Kilo Orchestrator** (Orchestrator, General, Explore). Kilo Code sets no limit on subagents, so 16 at a time and 100 in all, LittleWhale's highest. No messaging, no switching models. The board (episodic memory) is read and written by every agent that has it; an agent with `todo_write` writes Plans.

## Harnesses

Each holds the engine's `kilo` preset, with each agent's mode (`agentMode`) and own rules, and these changes, which `web/tests/catalog.test.mjs` checks:

| Harness | Changes from the `kilo` preset | Why |
|---|---|---|
| Kilo Code, Kilo Debug, Kilo Orchestrator | `planMode: false` | only Kilo Code's Plan agent plans |
| Kilo Plan | `planExitChoices: new-session, refine` | Kilo Code's "Continue here" switches the session to Code; here the plan goes to Code along a plan arrow ("Start new session") |
| Kilo Ask | `planMode: false`; `readOnlyBash` as the rules | one agent, so its rules are the harness's |

## Workflows

A chat with each harness, and **Kilo Plan then Code**: the user talks to Kilo Plan; a plan the user approves with **Start new session** goes along a plan arrow to Kilo Code, as Kilo Code's plan follow-up does (`kilocode/plan-followup.ts:370-516`); Code's answers go to the user.

## What LittleWhale does not reproduce yet

- Plan starts planning on its own in Kilo Code. The engine's `planModeAtStart` option, which would do that, is declared but not implemented, so the client turns plan mode on.
- Under the engine's `restrict` enforcement, plan mode refuses shell commands; Kilo Code's Plan runs read-only ones.
- Kilo Code's hand-over summary, written by its compaction agent, is not generated: the hand-over names the plan file and the todos.
- `apply_patch` replaces `edit` for GPT models in Kilo Code; here the agents have `edit`.
- Ask's prompt is the VS Code and JetBrains variant (Mermaid diagrams).
