# goals

## What it does

`create_goal`, `get_goal`, and `update_goal`: an agent creates a persisted goal from the user's request, reads it, and edits, pauses, resumes, completes, or blocks it. The automatic rounds that work toward it are the [goal-mode](../../features/goal-mode/README.md) feature's.

## How to use it

Name the tools in an agent's `tools`, and give the agent goals with goal-mode's `goals` option; without it each tool is left out with the note `The tool create_goal is not offered to <agent>: the harness does not let it hold goals (goals is off).`

| Tool | Classes |
|---|---|
| `create_goal` | `valid`, `unavailable` (no goals), `boundary` (a turn no human message started), `live` |
| `get_goal` | `valid`, `live` |
| `update_goal` | `valid`, `invalid-arguments` (no action), `failure` (a stale revision), `boundary` (a subagent completing a goal), `live` |

`limits` does not apply: the round cap is goal-mode's. Each tool returns DeepSeek Harness's JSON: `{ goal: null }`, or the goal's `id`, `revision`, `objective`, `phase`, `roundsStarted`, `maxGoalRounds`, its blocker when blocked, and `activation`.

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-goal` (row `tool-goal`) in the agent's preset with `blockedAfterConsecutiveRounds: 3`, its default; it registers the three tools and the goal guidance section over the platform's goal service.

## What it took from which project

DeepSeek Harness (MIT): the tools, their authority rules (create, edit, pause, and resume need a human's message in the turn; complete and blocked also accept the goal's own round), and their texts. Kilo Code's `goal` and `goal_report` are merged into them (engine/docs/provenance.md).

## Limits

- A paused goal is resumed by the client's goal command, not by the model: DeepSeek Harness refuses `update_goal` `resume` of a paused goal.
