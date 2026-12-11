# goal-mode

## What it does

One persisted goal per session, which the engine keeps working toward in automatic rounds while the agent is idle, until the goal is complete, blocked, paused, or out of rounds. A round that only arms a wait suspends the goal until the wait wakes the agent; rounds without progress pause it; questions to the user are refused while it runs.

## How to use it

| Option | Kind | Effect | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `goals` | toggle, per agent | The goal command works for the agent's session, and it is offered the [goals](../../tools/goals/README.md) family's tools | off | on | on | off |
| `goalMaxRounds` | 1–10 000, or no limit | Rounds a goal may start; at the cap it is blocked with `round-limit` | 20 | 256 | no limit | 20 |
| `goalStallRounds` | 1–20, or no limit, advanced | Rounds in a row without a successful tool call (the goal tools aside) before the goal is paused | 2 | no limit | 1 | no limit |
| `goalRoundDelaySeconds` | 0–600, advanced | Wait before each round starts | 5 | 0 | 5 | 0 |
| `goalWaits` | toggle | A round whose only successful calls scheduled a wakeup for its session or started a background job suspends the goal until the next turn that is not a round (the wakeup or the job's end) has run | on | off | on | off |

The client's command, DeepSeek Harness's `/goal`:

```js
await node.command("goal", { session: node.session, action: "create", objective: "Write three pages." });
// → { ok: true, text: "Goal created\nStatus: active\nObjective: …\nRounds: 0/20\nActivation: armed\n\nCommands: edit, pause, clear", goal: { id, revision, phase, … } }
```

`action` is `show`, `create`, `edit` (with `objective`), `pause`, `resume`, or `clear`. A goal created by the command or by `create_goal` starts its first round as soon as the agent is idle. A round's message is DeepSeek Harness's `<goal_round>` with the objective and `Round: n/cap`. After a node is closed and its session continued, an active goal starts no round until the client resumes it.

Behaviors: `create-needs-human`, `command-creates`, `round-starts`, `round-delay`, `child-report-refused`, `complete-stops`, `stall-pauses`, `max-rounds`, `wait-suspends`, `questions-blocked`, `resume-disarmed`, `human-during-round` (see [`feature.mjs`](feature.mjs)).

## How it works

`compile` mounts, at the root, DeepSeek Harness's round driver (`@deepseek-ai/dsh-goal-round-driver`, row `lw-goal-round-driver`) and [`plugin.mjs`](plugin.mjs), and sets the platform goal service's `defaultMaxGoalRounds` (no limit is its largest value). The goal service itself is the platform's `goal` row. [`rules.mjs`](rules.mjs) holds the command, the texts, and what a round counts as (`roundOutcome`, `afterRound`).

| Hook | What it does |
|---|---|
| `littlewhale.command("goal")` | Runs the command over `ctx.goals` |
| `agent/pre-step` | Holds a round's first step `goalRoundDelaySeconds`; a stop ends the wait |
| `session/event` | Follows each turn's tool calls and results, and whether the turn is a round |
| `agent/status` idle | Before the driver reads the goal, pauses a stalled goal (Kilo Code's reason, recorded as `plugin:littlewhale/goal-mode` `{ kind: "paused" }` and sent as a notice), disarms a waiting one (`{ kind: "waiting" }`), or resumes a waiting goal after a turn that was not a round |
| `tools/pre-execute` | Refuses `ask_user_question` while the agent's goal is active and armed, in Kilo Code's words |

## What it took from which project

DeepSeek Harness (MIT): the goal service, the round driver, the tools, the round message, the command and its texts, the round cap, and that a continued session's goal waits to be resumed. Kilo Code (MIT, commit 7c44bcc): the delay between rounds, the pause after a round without a successful action and its reason, waits that suspend a goal, and the refusal of questions.

## Limits

- The stall pause is `paused`, resumable by the user (DECISIONS C8); DeepSeek Harness only lets the model report `blocked`, after three rounds.
- A goal waiting on a wakeup or a job resumes after the next turn that is not a round, whatever started it, a user's message included.
- Questions are refused for the agent holding the goal; its subagents' questions are refused by DeepSeek Harness itself.
- The delay is the runtime's own timer, not the engine's clock.
