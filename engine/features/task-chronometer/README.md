# task-chronometer

## What it does

An agent has no sense of time. This feature tells an agent that is on a task, every so many minutes, how long it has been on it: `You have been working on your current task for 15 minutes.` It asks for nothing.

## How to use it

| Option | Kind | Effect | Every preset |
|---|---|---|---|
| `taskChronometer` | toggle, per agent | The agent is told | off |
| `chronometerMinutes` | 1–1440 | How often | 5 |

The agent needs a planner ([smart-planner](../smart-planner/README.md)), which gives it its tasks. Without one it is told nothing, and the node says so in a note when it opens.

The sentence follows the first tool call that ends past each interval. Several intervals passed in one long call, such as a launch the agent waited for, are told once with the whole time. A task counts from when it became the agent's current one; the next task, and each other agent, has a time of its own. Where the sentence goes is `noticePlacement` of the [nudges](../nudges/README.md) feature: at the end of the tool's result, or as a message of its own.

Behaviors: `told-after-a-call`, `once-per-step`, `own-time-per-task`, `own-time-per-agent`, `silent-without-task`, `user-message-placement` (see [`feature.mjs`](feature.mjs)).

## How it works

[`rules.mjs`](rules.mjs) says when an interval has passed that was not told. [`plugin.mjs`](plugin.mjs), at the root, asks it at `tools/post-execute`, with the current task and its start from the service `littlewhaleSmartPlanner`. What each agent was last told is kept in memory and dropped with the agent.

## What it took from which project

Nothing: it is LittleWhale's, from issue 32.

## Limits

- An agent inside a long call, or thinking, is told nothing until its next tool call ends.
- A task's time runs on while the node is closed: a session continued the next day is told the night too.
- After a restart the time is told again at the first call past the first interval.
