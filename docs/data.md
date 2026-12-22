# Data and settings on disk

LittleWhale keeps everything you create in its home folder, `~/.littlewhale`. Set `LITTLEWHALE_HOME` before `npm run start:web` to use another folder, for example to keep separate workspaces.

| Path | Contents |
|---|---|
| `providers.json` | Inference providers, **with their API keys in plain text**; readable only by your user |
| `mcp-secrets.json` | MCP servers' secrets (environment values and headers); readable only by your user |
| `model-settings.json` | Your settings per model: sampling, and how the model reasons, when you declared it |
| `agents.json` | Your agents |
| `swarms.json` | Your swarms |
| `harnesses.json` | Your harnesses |
| `workflows.json` | Your workflows |
| `workflow-options.json` | Each workflow's [options](workflows.md#options), predefined ones included: the model its agents without one run on, among them the Workflow Wizard's and those of the Kanban boards' teams, and the [folder](mini-coder.md#the-folder) you chose for Mini Coder's chats. A version before kept the wizard's in `wizard.json`, which the server takes over once and removes |
| `runs.json` | Runs, but for those a board launched once they have ended, which go to their board's `runs/` |
| `log-groups.json` | Log groups |
| `environments.json` | Saved environments. The environments a board makes for its teams' runs are not listed in the interface, and their records are removed once no run uses them |
| `environments/<name>/` | The default folders of new environments |
| `logs/<log group>/<run id>/` | Each run's logs ([Schedules and logs](schedules-and-logs.md#logs)) |
| `boards.json` | Your [Kanban boards](boards.md) |
| `board-options.json` | Your settings of the predefined boards: directory, human in the loop, limits, and each team's workflow |
| `boards/<board id>/` | One board's tickets (`state.json`), their text, notes, and calls (`tickets/`), its history (`events.jsonl`), what it is doing (`pump.json`), its teams' ended runs (`runs/`), and each ticket's work folder (`work/<ticket>/`, a git worktree of the board's directory) ([What a board writes](boards.md#what-a-board-writes-and-where)) |
| `trainings/<id>/` | One [training](agent-training.md): its sheet (`training.json`), the problem set and the agent's place as they were when it started, the reference's runs, every version, its rounds (`rounds.jsonl`), and every run with its output, trace, and judgements |
| `problem-sets/<folder>/` | Your [problem sets](agent-training.md#making-a-problem-set) |
| `references/<workflow id>/<problem set>/<problem>/` | Your [reference library](agent-training.md#measured-once): the reference each of your trainings measured, one per workflow and problem, with nothing of your machine in it |
| `desktop.json` | Icon positions and Favorites |
| `dsh/` | The agents' sessions (conversations) |
| `schedules.json` | Tasks agents scheduled |
| `pull-requests/<repository>/` | Internal pull requests' records, one `.md` and one `.diff` each, with `repository.json` naming the repository ([Pull requests](pull-requests.md)); the harness's **Pull requests folder** may put them elsewhere |
| `swarm-memory/` | Swarms' episodic memory; a board's team keeps one of its own on each board |
| `file-history/` | What each turn changed, for **Changes by turn** and revert |
| `nodes/`, `engine/` | The engine's working files |

Predefined agents, swarms, harnesses, workflows, boards, trainings, problem sets, and references are not in the home folder: they are in the repository's `agents/`, `swarms/`, `harnesses/`, `workflows/`, `boards/`, `trainings/`, `problem-sets/`, and `references/` folders. The prompt and tool libraries are the repository's `prompts/` and `tools/` folders.

### In the folder agents work in

LittleWhale also keeps a folder of its own, `.littlewhale/`, in each folder agents work in, your projects included. It holds only what the runs needed there, and nothing in it is part of your project:

| Path | Contents |
|---|---|
| `.littlewhale/home/`, `.littlewhale/tmp/` | The home and temporary folder of the commands agents run ([Safety](harnesses.md#safety)) |
| `.littlewhale/tool-output/` | The whole of each tool result that was cut for the model |
| `.littlewhale/skills/`, `.littlewhale/repos/`, `.littlewhale/python-packages/` | Copies of the skills agents loaded, repositories they cloned, and packages their Python installed |
| `.littlewhale/media/`, `.littlewhale/plans/` | Images, audio, and video agents made, and plans they wrote in plan mode |
| `.littlewhale/transcript-<agent>.md` | An agent's whole conversation, once its context was compacted |
| `.littlewhale/.gitignore`, `.littlewhale/.ignore` | What keeps the folder out of your project: git ignores everything in it, so it never shows in `git status` and you need not add it to a file of yours; the second lets agents still search in it |

You may delete the folder when no run is working there; LittleWhale makes it again when it needs it. A `.gitignore` of yours in it is left as it is.

## Backing up

Copy the home folder while the server is stopped. Because `providers.json` and `mcp-secrets.json` hold secrets in plain text, treat the copy as you would a password file.

## Resetting

Right-click **My Little Whale** on Advanced View and choose **Reset to Factory Defaults**. After you confirm, the server stops every run and deletes everything in the home folder except `providers.json`; tick **Delete providers also** to delete that too. Environments you pointed at your own folders elsewhere, and the directories of your boards, are not touched, only LittleWhale's home folder: the branches a board made there stay. Before it deletes them, the reset closes each board's work folders through git, as a board does when a ticket is merged, so a board's directory keeps no record of them and its tickets' branches can be checked out at once; what a team left uncommitted in a work folder is discarded.

To reset only the desktop layout, right-click the empty part of Advanced View and choose **Arrange Icons**.
