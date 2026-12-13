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
| `workflow-options.json` | Each workflow's [options](workflows.md#options), predefined ones included: the model its agents without one run on, among them the Workflow Wizard's and Self-Improvement's. A version before kept the wizard's in `wizard.json`, which the server takes over once and removes |
| `self-improvement/setup.log` | The output of the last preparation of Self-Improvement's working copy: copying the code and installing its dependencies |
| `runs.json` | Runs |
| `log-groups.json` | Log groups |
| `environments.json` | Saved environments |
| `environments/<name>/` | The default folders of new environments |
| `environments/littlewhale-self-improvement/` | Self-Improvement's working copy: a copy (git clone) of LittleWhale's code, with its dependencies installed, where its agents work. `.git/littlewhale-cloned` in it says the copy completed and `.littlewhale/self-improvement-ready` that it is ready; delete the folder to have it copied again at the next start |
| `logs/<log group>/<run id>/` | Each run's logs ([Schedules and logs](schedules-and-logs.md#logs)) |
| `desktop.json` | Icon positions and Favorites |
| `dsh/` | The agents' sessions (conversations) |
| `schedules.json` | Tasks agents scheduled |
| `pull-requests/<repository>/` | Internal pull requests' records, one `.md` and one `.diff` each, with `repository.json` naming the repository ([Pull requests](pull-requests.md)); the harness's **Pull requests folder** may put them elsewhere |
| `swarm-memory/` | Swarms' episodic memory |
| `file-history/` | What each turn changed, for **Changes by turn** and revert |
| `nodes/`, `engine/` | The engine's working files |

Predefined agents, swarms, harnesses, and workflows are not in the home folder: they are in the repository's `agents/`, `swarms/`, `harnesses/`, and `workflows/` folders. The prompt and tool libraries are the repository's `prompts/` and `tools/` folders.

## Backing up

Copy the home folder while the server is stopped. Because `providers.json` and `mcp-secrets.json` hold secrets in plain text, treat the copy as you would a password file.

## Resetting

Right-click **My Little Whale** on the desktop and choose **Reset to Factory Defaults**. After you confirm, the server stops every run and deletes everything in the home folder except `providers.json`; tick **Delete providers also** to delete that too. Environments you pointed at your own folders elsewhere are not touched, only LittleWhale's home folder.

To reset only the desktop layout, right-click the empty desktop and choose **Arrange Icons**.
