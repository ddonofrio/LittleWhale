# Vendored: DeepSeek Harness's agents, as LittleWhale models them

The agents, swarms, harnesses, and workflows under `agents/vendor/deepseek-harness`, `swarms/vendor/deepseek-harness`, `harnesses/vendor/deepseek-harness`, and `workflows/vendor/deepseek-harness` reproduce the agent presets of DeepSeek Harness's Web app, as vendored in `vendor/deepseek`, with their default values. DeepSeek Harness is MIT-licensed ([LICENSE](LICENSE)). Paths below are relative to `vendor/deepseek` unless they start with a LittleWhale folder.

## How a preset is split

A DeepSeek Harness preset (`packages/bundle/web-app/presets/<id>.patch.yml`) is one list of plugins: a persona, tools, compaction, plan mode, delegation. LittleWhale puts each in its place: the persona and the tools make the **agent**, delegation makes the **swarm**, and the rest is the **harness**, which holds the engine's `deepseek` preset. So several presets share an agent and differ in the harness.

| Preset | Agent | Swarm | Harness | Workflow |
|---|---|---|---|---|
| `standard` | Coding Agent | DeepSeek Harness | DeepSeek Harness | DeepSeek Harness |
| `ptc` | Coding Agent | DeepSeek Harness | DeepSeek PTC | DeepSeek PTC |
| `minimal` | Minimal | DeepSeek Minimal | DeepSeek Minimal | DeepSeek Minimal |
| `pair` (the Web app's default, `web-app/cordis.patch.yml:450-454`) | Pair Lead, Pair Coder | DeepSeek Pair of Coders | DeepSeek Pair of Coders | DeepSeek Pair of Coders |
| `cordis` | left out: it customizes DeepSeek Harness itself | | | |

## Agents

- **Coding Agent** (`standard.patch.yml`). No prompt of its own: the `deepseek` preset's `fallbackPrompt` gives it the persona `presets/persona-coding-agent.md`, "You are a coding agent powered by the {{model}} model." Its tools are those its plugins register on macOS and Linux: `bash` (tool-bash), `read`, `write`, `edit`, `read_image` (tool-fs, `applyPatch: false`), `glob`, `grep` (tool-fs-search), `job_*` (tool-jobs), `schedule_*` (tool-schedule), `skill`, `*_goal` (tool-goal), `exit_plan_mode` (plan-mode), `subagent`, `subagent_fork`, `list_subagent_models` (tool-subagent with `modelSelection` and `modelDiscovery`), `send_message`, `list_agents`, `wait_agent` (tool-subagent-control; `interrupt: false`, so no `interrupt_agent`), `workflow`, `ask_user_question`, `todo_write`, `web_search`, `web_fetch`, `present`, `office_*`. `cordis_inspect` and `plugin_manager` manage DeepSeek Harness's plugins and are not in LittleWhale's library.
- **Minimal** (`minimal.patch.yml`). Its prompt is `presets/persona-minimal.md`, the whole system prompt there (`complete: true`). Tools: `bash` and `read_image` (tool-fs with `read`, `write`, `edit` off).
- **Pair Lead** and **Pair Coder** (`pair.patch.yml`, `packages/subagent/tool-subagent/src/pair-of-coders.ts`). DeepSeek Harness runs both roles from one preset and picks the persona by depth: the root gets `lead.md`, its partner `coder.md`. Here they are two agents, each with its half of `system-prompt/pair-of-coders-persona.md` as prompt sections. Both have Standard's tools without `subagent_fork`, `workflow`, and `list_subagent_models`, and with `team_task_*`, since the Web app starts Pair with Teamwork on (`web-app/cordis.patch.yml:441-445`). The Coder has no `subagent`: it never launches agents.

## Swarms

- **DeepSeek Harness**: the Coding Agent may launch itself (a child joins its parent's preset, `subagent/src/child-agent.ts:192-208`), 8 at a time (`maxActiveSubagents`, `subagent/src/index.ts:205`), with no limit in all (LittleWhale's highest, 100). Messaging is on (`send_message`). It does not switch its own model.
- **DeepSeek Minimal**: the agent alone.
- **DeepSeek Pair of Coders**: the Lead starts; it launches the Coder once and gives it later assignments with `send_message` (a repeated launch queues, `pair-of-coders.ts:190-194`), so one at a time and one in all.

Every member's memory is none, but Plans write for an agent with `todo_write`: DeepSeek Harness has none of LittleWhale's shared memories.

## Harnesses

Each holds the engine's `deepseek` preset ([engine/docs/options.md](../../../engine/docs/options.md)), with these changes, which `web/tests/catalog.test.mjs` checks:

| Harness | Changes from the `deepseek` preset | Why |
|---|---|---|
| DeepSeek Harness | none | |
| DeepSeek PTC | `toolPresentation: ptc`; a rule that denies `workflow` | tool-executor-ptc sends only `run_code`; `workflow-ptc` and `tool-workflow` are disabled in `ptc.patch.yml` |
| DeepSeek Minimal | no harness identity, tool guidance, environment block, date, instruction files, or skills; no tool-result pruning; no plan mode, goals, or questions | the persona is `complete` with `includeRuntimeContext: false` (`packages/core/system-prompt/src/index.ts:774-813`); the preset mounts no pruner, plan, goal, or ask-user row |
| DeepSeek Pair of Coders | `todoParallelInProgress: false` | tool-todo `allowParallelInProgress: false` |

## What LittleWhale does not reproduce yet

- Minimal's `bash` is persistent in DeepSeek Harness (tool-bash-persistent, with its own description); LittleWhale's `bash` is not.
- Pair: the coding-pair `subagent` takes `prompt` and `lead_scope`, names the partner `coder`, and adds the coordination directory (`system-prompt/pair-of-coders-coordination.md`) and the Lead's steering reminder (`reminders/coding-pair-lead.md`). LittleWhale's `subagent` is the general one, and none of those three is sent.
- PTC: DeepSeek Harness keeps every tool's own section in the prompt under PTC; how LittleWhale presents them is the tool-presentation feature's.
- The prompts of DeepSeek Harness's background calls (session title, compaction summary) are in `prompts/vendor/deepseek-harness/tasks`; the engine sends its own copies under the `deepseek` preset.
