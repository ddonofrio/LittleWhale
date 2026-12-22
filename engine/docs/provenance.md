# Provenance

Little Whale Harness is one harness. Its tools and behaviors were gathered from three projects, and this page records where each came from and what was decided when two of them did the same job.

| Project | In this repository | License |
|---|---|---|
| DeepSeek Harness | [`vendor/deepseek`](../../vendor/deepseek/README.md), built and run | MIT |
| Kilo Code | [`vendor/kilo`](../../vendor/kilo/VENDORED.md), source for reference, commit `7c44bcc` | MIT |
| Unsloth Studio | [`vendor/unsloth`](../../vendor/unsloth/VENDORED.md), source for reference, commit `2453070` | AGPL-3.0 |

## Tools

The [tool library](../../tools/README.md) described 194 tools of the three projects and 12 of LittleWhale's own. The engine runs one tool per job.

**How a job's tool was chosen**

1. When DeepSeek Harness has a tool for the job, that tool is kept as DeepSeek Harness defines it: the engine runs its implementation unchanged.
2. When it has none, the tool is ported from the project whose design suits small models better, and kept as that project defines it.
3. When the projects' tools for a job differ enough that neither covers the other, they are merged into a tool of LittleWhale's own.

A tool kept as a project defines it stays under `tools/vendor/<project>`; a merged or new tool is under `tools/littlewhale`.

**What the model is told.** The library shows exactly the description and parameters the engine sends a model, and an end-to-end test ([`e2e/library.e2e.mjs`](../e2e/library.e2e.mjs)) compares them with real requests. Where a project's text speaks of something the engine does not have (an editor, a panel beside a chat, its own galleries and ids, a tool no family runs), the engine's text changes it with the fewest words; such a tool is no longer kept as the project defines it, and is **adapted**: its file is under `tools/littlewhale`, its `source` names the project's tool, and the project's own text stays under `prompts/vendor` as a reference. [`tools/consolidation.json`](../../tools/consolidation.json) records each move (`moved`).

**What was left out**

- A tool that needs another company's cloud or account.
- A tool whose subject is its own application: Unsloth Studio's models and training, DeepSeek Harness's plugin system and Web host, Kilo's editor extension.
- A tool the engine has no use for as a tool, because the engine does the job itself.

### Tools the engine runs

| Family | Tool | From | Runs on |
|---|---|---|---|
| **Files** | `read`, `write`, `edit`, `apply_patch` | DeepSeek Harness | its `tool-fs` |
| | `read_image` | DeepSeek Harness | its `tool-fs`; the model must take images |
| | `glob`, `grep` | DeepSeek Harness | its `tool-fs-search` (ripgrep) |
| **Shell** | `bash` (POSIX), `pwsh` (Windows) | DeepSeek Harness | its sandboxed shell |
| | `job_output`, `job_list`, `job_kill` | DeepSeek Harness | its jobs |
| | `job_background` | LittleWhale | the engine: the long-commands feature gives it to an agent with a shell |
| | `terminal_open`, `terminal_close`, `terminal_list`, `terminal_read`, `terminal_send`, `terminal_signal` | DeepSeek Harness | its persistent terminals |
| **Code** | `python` | Unsloth Studio | ported: a sandboxed Python process |
| | `run_code` | DeepSeek Harness | its programmatic tool calling: the agent calls its other tools from a program |
| | `notebook_read`, `notebook_edit`, `notebook_execute` | Kilo Code | ported over `.ipynb` files and a Jupyter kernel |
| **Web** | `web_fetch` | DeepSeek Harness | its fetcher |
| | `web_search` | DeepSeek Harness | its tool, with a search backend of the engine's own that needs no account |
| | `browser_navigate`, `browser_snapshot`, `browser_find`, `browser_click`, `browser_type`, `browser_select`, `browser_scroll`, `browser_press_key`, `browser_move_mouse`, `browser_drag`, `browser_evaluate`, `browser_screenshot`, `browser_history`, `browser_tabs` | Unsloth Studio | ported: a browser the engine drives, read as text with references |
| **Computer use** | `computer` | Unsloth Studio | ported onto the desktop driver DeepSeek Harness installs |
| **Agents** | `subagent`, `subagent_fork`, `list_subagent_models` | LittleWhale, merging DeepSeek Harness's tools of the same names and Kilo's `task` | the engine, on DeepSeek Harness's subagent service: a swarm's limits apply, and an answer can come back in the call |
| | `send_message`, `list_agents`, `wait_agent`, `interrupt_agent` | LittleWhale, from DeepSeek Harness's tools of the same names | the engine: they reach every agent of the node, across swarms, and follow who may stop whom |
| | `team_task_create`, `team_task_get`, `team_task_list`, `team_task_update` | DeepSeek Harness | its team board |
| | `workflow`, `ralph` | DeepSeek Harness | its workflow engine |
| | `structured_output` | DeepSeek Harness | its subagents; given to an agent launched with an output schema |
| | `deep_research` | Unsloth Studio | ported |
| | `set_model`, `set_reasoning_effort` | LittleWhale | the engine |
| **Planning** | `todo_write`, `ask_user_question`, `exit_plan_mode` | DeepSeek Harness | its plugins |
| | `create_goal`, `get_goal`, `update_goal` | DeepSeek Harness | its goals |
| | `read_plans` | LittleWhale | the engine |
| | `task_done`, `task_cancel_request`, `task_change_request`, `leave_pending` | LittleWhale | the engine: the smart-planner feature gives them to an agent with a planner |
| **Memory** | `memory_read`, `memory_write`, `memory_delete` | LittleWhale | the engine: the swarm's memory |
| | `read_context`, `write_context`, `read_compacted_context`, `write_compacted_context`, `reset_context`, `read_dialogue` | LittleWhale | the engine |
| **Schedule** | `schedule_create`, `schedule_edit`, `schedule_list`, `schedule_view` | DeepSeek Harness | its scheduler |
| **Knowledge** | `lsp` | DeepSeek Harness | its language-server client |
| | `knowledge_search` | LittleWhale, merging Kilo's `semantic_search` and Unsloth's `search_knowledge_base` and `search_conversation` | the engine: an index of the environment's files, attached documents among them, and of the turns compaction removed from an agent's conversation, searched by words and, with an embeddings service, by meaning |
| | `embed` | Unsloth Studio | ported onto the definition's embeddings service |
| | `list_session`, `list_workspace`, `session_search`, `session_trace`, `session_event_read`, `session_event_search`, `session_event_trace` | DeepSeek Harness | its session query |
| | `repo_clone`, `repo_overview` | Kilo Code | ported |
| **MCP** | `list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource` | DeepSeek Harness | its MCP client |
| | `mcp_tool_search` | LittleWhale, merging Unsloth's `mcp_tool_search` and DeepSeek Harness's `mcp__<server>__load_tools` | the engine: finds and loads the tools of connected servers on demand |
| **Media** | `generate_image` | LittleWhale, merging Kilo's and Unsloth's two | the engine, on an image provider |
| | `generate_video` | LittleWhale, merging Unsloth's two | the engine, on a video provider |
| | `generate_audio`, `transcribe` | Unsloth Studio | ported onto speech providers; `generate_audio` keeps the speak and clone workflows, the only ones with a common provider API |
| | `analyze_audio` | Unsloth Studio | ported |
| | `chart` | Kilo Code | ported; the client draws it |
| | `render_html` | Unsloth Studio | ported; the client draws it |
| | `office_render`, `office_convert`, `office_recalculate` | DeepSeek Harness | its office kit |
| | `present` | DeepSeek Harness | its plugin |
| **Skills** | `skill` | LittleWhale, merging DeepSeek Harness's `skill` and Unsloth's `read_skill` | the engine: DeepSeek Harness's skill block, with Unsloth's pages and resource reads |
| | `create_skill` | Unsloth Studio | ported |
| **Context** | `compact`, `get_context_info` | Kilo Code | ported |
| **Worktrees** | `enter_worktree`, `exit_worktree` | DeepSeek Harness | its worktrees |
| **Unreal** | `unsloth_game_tools.GameTemplateTools`, `unsloth_level_tools.LevelSaveTools` | Unsloth Studio | their own Python, inside Unreal Editor, reached through its MCP server |

### Adapted tools

| Tool | From | What the engine's text changes |
|---|---|---|
| `notebook_read`, `notebook_edit`, `notebook_execute` | Kilo Code | A live, possibly unsaved VS Code notebook becomes a Jupyter notebook (.ipynb file); `notebook_edit` saves the file instead of leaving the document dirty; `notebook_execute` runs the cell in a kernel the engine starts, not one the user selected in VS Code |
| `repo_clone` | Kilo Code | The cache is inside the working folder (`.littlewhale/repos`), not under Kilo's data directory |
| `generate_audio` | Unsloth Studio | Its speak and clone workflows only, on the definition's speech service: the parameters for Studio's other workflows, models, galleries, and ids are gone, and `reference` is a file of the agent's folder |
| `transcribe`, `analyze_audio` | Unsloth Studio | `audio` is a file of the agent's folder, not one of Studio's ids or a path on its computer; Studio's translation, speaker labels, model choice, and Audio history are gone |
| `browser_scroll` | Unsloth Studio | It turns the mouse wheel, where Studio moves the page, so a page that listens to the wheel gets it; `notches`, `x` and `y` say how far and where |
| `browser_press_key` | Unsloth Studio | It presses any key, and several together, where Studio's takes one of fourteen |
| `browser_screenshot` | Unsloth Studio | `path` keeps the picture in a file of the agent's folder, for a later look or for another agent; Studio only shows it |
| `browser_navigate`, `browser_history`, `browser_tabs` | Unsloth Studio | The browser panel beside the chat becomes the browser; the history is the pages this browser opened, not the user's; `browser_tabs` no longer names `browser_read_file` and `browser_edit_file`, which no family runs |

Two kept tools changed in their library files only, to show what the engine sends: `ask_user_question` lists no `timeout`, which DeepSeek Harness adds only in its timed mode and the engine does not use, and `structured_output` names DeepSeek Harness's description, which its file had left out.

### Tools that did the same job

| Kept | Not kept, and from where |
|---|---|
| `read` | Kilo `read`; Unsloth `browser_read_file` |
| `read_image` | Unsloth `view_image` |
| `write` | Kilo `write` |
| `edit` | Kilo `edit`; Unsloth `edit_file`, `str_replace_based_edit_tool`, `browser_edit_file`; DeepSeek Harness `str_replace_editor` |
| `apply_patch` | Kilo `apply_patch`; Unsloth `apply_patch` |
| `glob`, `grep` | Kilo `glob`, `grep` |
| `bash` | Kilo `bash`; Unsloth `bash`, `terminal` |
| `job_output`, `job_list`, `job_kill` | Kilo `background_process` |
| `run_code` | Kilo `execute` |
| `web_fetch` | Kilo `webfetch` |
| `web_search` | Unsloth `web_search`; Kilo `websearch`, which also needs Kilo's or another company's search service |
| `browser_*` | DeepSeek Harness `stagehand_act`, `stagehand_extract`, `stagehand_navigate`, `stagehand_observe`, `stagehand_screenshot`, `stagehand_tabs`, which need a second model with its own key; Kilo `browser_open`, which needs its editor extension |
| `computer` | Unsloth's second `computer`, the Anthropic-compatible schema of the same tool |
| `subagent`, `subagent_fork` | DeepSeek Harness `subagent`, `subagent_fork`; Kilo `task` |
| `list_subagent_models` | DeepSeek Harness `list_subagent_models`; Kilo `agent_manager_models` |
| `send_message`, `list_agents`, `wait_agent`, `interrupt_agent` | DeepSeek Harness's four of the same names, which reach only one agent's own subagents |
| `memory_read`, `memory_write`, `memory_delete` | Kilo `kilo_memory_save`, `kilo_memory_recall`, `board_read`, `board_post`; Unsloth `update_memory`, `memory` |
| `structured_output` | Kilo `StructuredOutput` |
| `todo_write` | Kilo `todowrite` |
| `ask_user_question` | Kilo `question`, `suggest` |
| `exit_plan_mode` | Kilo `plan_exit`, `open_plan` |
| `create_goal`, `get_goal`, `update_goal` | Kilo `goal`, `goal_report` |
| `schedule_*` | Kilo `cron_create`, `cron_list`, `cron_delete`, `schedule_wakeup`, `cancel_wakeup` |
| `lsp` | Kilo `lsp` |
| `knowledge_search` | Kilo `semantic_search`; Unsloth `search_knowledge_base`, `search_conversation` (its `conversation` scope searches the same archive) |
| `session_search` and the other session tools | Kilo `kilo_local_recall` |
| `list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource` | Kilo's three of the same names; Unsloth `mcp__<server>__read_resource` |
| `mcp_tool_search` | DeepSeek Harness `mcp__<server>__load_tools`; Unsloth `mcp_tool_search` |
| `generate_image` | Kilo `generate_image`; Unsloth's two `generate_image` |
| `generate_video` | Unsloth's two `generate_video` |
| `skill` | DeepSeek Harness `skill`; Kilo `skill`; Unsloth `read_skill` |

### Tools left out

| Tool | From | Why |
|---|---|---|
| `notify_user`, `send_file` | Kilo Code | They reach the user through Kilo's own service and mobile app |
| `link_pr` | Kilo Code | It records a pull request for Kilo's session view and service |
| `agent_manager` | Kilo Code | Kilo's editor extension does the work |
| `invalid` | Kilo Code | The engine answers a malformed call itself; no model calls this tool |
| `subagent_oar` | DeepSeek Harness | It runs other companies' agent programs under their accounts |
| `session_send_message` | DeepSeek Harness | It messages sessions of DeepSeek Harness's Web host; in LittleWhale a workflow connects harnesses |
| `user_terminal_list`, `user_terminal_read` | DeepSeek Harness | They read terminals a person opened in DeepSeek Harness's Web interface |
| `plugin_manager`, `plugin_market`, `cordis_inspect` | DeepSeek Harness | They manage DeepSeek Harness's plugin system, which the engine composes itself |
| `load_workspace_dependencies` | DeepSeek Harness | It serves a runtime payload DeepSeek Harness's own distribution packages |
| `list_models`, `load_model`, `unload_model`, `plan_load`, `download_model`, `export_model`, `start_training`, `list_training_runs`, `datasets`, `run_recipe`, `get_job`, `cancel`, `chat`, `studio_status` | Unsloth Studio | They operate Unsloth Studio: its models, training, datasets, and jobs |
| `system_one` | Unsloth Studio | It needs decision models only Unsloth Studio serves |
| `list_media`, `voices` | Unsloth Studio | They list Unsloth Studio's own galleries and saved voices |

## Features

The harness's behaviors were gathered the same way. Each feature's README says what it took from which project; [options.md](options.md) lists, for every option, what each project calls it.
