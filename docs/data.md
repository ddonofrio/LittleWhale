# Data and settings on disk

LittleWhale keeps everything you create in its home folder, `~/.littlewhale`. Set `LITTLEWHALE_HOME` before `npm run start:web` to use another folder, for example to keep separate workspaces.

| Path | Contents |
|---|---|
| `providers.json` | Inference providers, **with their API keys in plain text**; readable only by your user |
| `mcp-secrets.json` | MCP servers' secrets (environment values and headers); readable only by your user |
| `model-settings.json` | Your sampling settings per model |
| `agents.json` | Your agents |
| `swarms.json` | Your swarms |
| `harnesses.json` | Your harnesses |
| `workflows.json` | Your workflows |
| `wizard.json` | The model last chosen for the Workflow Wizard |
| `runs.json` | Runs |
| `log-groups.json` | Log groups |
| `environments.json` | Saved environments |
| `environments/<name>/` | The default folders of new environments |
| `logs/<log group>/<run id>/` | Each run's logs ([Schedules and logs](schedules-and-logs.md#logs)) |
| `desktop.json` | Icon positions and Favorites |
| `dsh/` | The agents' sessions (conversations) |
| `schedules.json` | Tasks agents scheduled |
| `swarm-memory/` | Swarms' episodic memory |
| `file-history/` | What each turn changed, for **Changes by turn** and revert |
| `nodes/`, `engine/` | The engine's working files |

Predefined agents, swarms, harnesses, and workflows are not in the home folder: they are in the repository's `agents/`, `swarms/`, `harnesses/`, and `workflows/` folders. The prompt and tool libraries are the repository's `prompts/` and `tools/` folders.

## Backing up

Copy the home folder while the server is stopped. Because `providers.json` and `mcp-secrets.json` hold secrets in plain text, treat the copy as you would a password file.

## Resetting

Right-click **My Little Whale** on the desktop and choose **Reset to Factory Defaults**. After you confirm, the server stops every run and deletes everything in the home folder except `providers.json`; tick **Delete providers also** to delete that too. Environments you pointed at your own folders elsewhere are not touched, only LittleWhale's home folder.

To reset only the desktop layout, right-click the empty desktop and choose **Arrange Icons**.
