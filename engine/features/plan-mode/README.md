# plan-mode

## What it does

A session in plan mode explores and writes a plan, then presents it with `exit_plan_mode` (the [planning](../../tools/planning/README.md) family's tool) for the user to review before anything is changed. The review is a question to the client; its answer decides whether the session leaves plan mode and implements the plan, hands it to a new session, or keeps planning.

## How to use it

| Option | Kind | Effect | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `planMode` | toggle, per agent | The client may put the agent's session in plan mode, and the agent is offered `exit_plan_mode` | off | on | on | off |
| `planModeAtStart` | toggle, per agent | **Not implemented yet.** Every session of the agent would start in plan mode, as Kilo Code's Plan agent does. On, the harness is refused when it runs, with `NOT_IMPLEMENTED` | off | off | off | off |
| `planModeEnforcement` | `advice` \| `restrict` | `advice`: every tool stays callable, the guidance asks for no changes. `restrict`: only tools declared read-only, `exit_plan_mode`, `ask_user_question`, `todo_write`, and writes inside `.littlewhale/plans` run | restrict | advice | restrict | advice |
| `planReminder` | `system-section` \| `every-turn` | DeepSeek Harness's guidance as a system prompt section, or Kilo Code's plan prompt and plan-file reminder at the start of each turn | every-turn | system-section | every-turn | system-section |
| `planExitChoices` | list of `here`, `new-session`, `refine` | The review's answers, in order. Empty: the plan is approved as presented | here, refine | here, refine | new-session, here, refine | here, refine |

The client turns plan mode on and off for a session:

```js
await node.command("plan-mode", { session: node.session, active: true, text: "Plan a contact page." });
// → { session, active: true, text: "Plan mode on." }
```

`text`, when given, starts the agent's next turn. `exit_plan_mode` needs a client that answers questions (`client: { questions: true }`); the review arrives as an `interaction` of kind `question` with Kilo Code's question, "Ready to implement?", the plan as its `detail`, and one option per configured answer: "Continue here", "Start new session", "Keep refining". The answer:

| Answer | Plan mode | What follows |
|---|---|---|
| here | ends | The next turn starts with "Implement the plan above." |
| new-session | stays | The client receives a `feature` event `plan-handover` with `{ session, file, text }`, `text` being Kilo Code's hand-over (the plan file, then the open todos); the client opens the new session |
| refine | stays | The next turn starts with "Continue refining the plan. Do not implement yet." |
| the user's own words (`custom`) | stays | The next turn starts with them |
| dismissed (`{ cancelled: true }`) | stays | Nothing; the user replies in their own message |

Every answer ends the turn that called `exit_plan_mode`: no further request is made in it. The plan is saved first to `.littlewhale/plans/<time>-<title>.md` in the environment, the same file for every later plan of the session.

Behaviors: `enter-command`, `system-section`, `every-turn`, `restrict-outside`, `restrict-inside`, `advice-allows`, `heading-required`, `not-in-plan-mode`, `exit-ends-turn`, `answer-here`, `answer-new-session`, `answer-refine`, `answer-own-words`, `dismissed`, `no-reviewer`, `survives-resume` (see [`feature.mjs`](feature.mjs)).

## How it works

[`rules.mjs`](rules.mjs) holds the texts, the review's question and how its answer is read, the plan file's name, and `restrictDecision`, which reads what a tool declares (`readOnly`, `paths`) to decide a call. [`plugin.mjs`](plugin.mjs) is mounted at the root when some agent has plan mode:

| Hook | What it does |
|---|---|
| `littlewhale.command("plan-mode")` | Records `plugin:littlewhale/plan-mode` `{ kind: "mode", active }` in the session's log, folded by a session projection, so the mode survives a resume |
| `agent/pre-step` | Adds DeepSeek Harness's switch notice after the command, and under `every-turn` the reminder to the first step of each turn; both are messages the log holds |
| `systemPrompt.section` | Under `system-section`, DeepSeek Harness's guidance while plan mode is on, and its "Plan mode is inactive" line after |
| `tools/pre-execute` | Under `restrict`, refuses what `restrictDecision` refuses. A call of a [tool alias](../tool-aliases/README.md) is judged as the call of its target it makes, with the mapped arguments ([`callAsDeclared`](../../definition/arguments.mjs), from each agent's tool declarations that compile gives the feature by preset, `declarations(agent)`): an alias of `read` runs, and an alias of `write` is refused as that write is |

It provides `littlewhalePlanMode` (`active`, `save`, `leave`, `followup`, `choices`), which the planning family's [`exit-plan-mode.mjs`](../../tools/planning/exit-plan-mode.mjs) uses. The review goes through DeepSeek Harness's user-questions service, which the host turns into an interaction.

## What it took from which project

- DeepSeek Harness (MIT): the `exit_plan_mode` tool's description and parameter, the `# ` heading check, the guidance text of its base bundle, the switch notices, the "Plan approved" and "dismissed" results, and the no-reviewer error (packages/plan/plan-mode).
- Kilo Code (MIT, commit 7c44bcc): `restrict` (a plan agent writes only plan files), the plan file's name, the native plan prompt and plan-file reminder sent every turn (adapted: the engine saves the plan `exit_plan_mode` is given, instead of Kilo's agent writing it and passing its path), the review's question and answers, the follow-up messages, and the hand-over text (packages/opencode/src/kilocode/plan-followup.ts, session/prompt.ts).

## Limits

- `planModeAtStart` is declared but not implemented: compiling a definition where an agent has it on (with `planMode` on) throws `NOT_IMPLEMENTED`. Until it is, the client puts a session in plan mode with the `plan-mode` command. Kilo Code's Plan agent, in `agents/vendor/kilo`, needs it to start planning on its own.
- `new-session` does not create the session: the client receives the hand-over and opens it. Kilo Code's hand-over summary written by a small model is not generated; the hand-over names the plan file and the todos.
- `restrict` refuses a shell command in plan mode; Kilo Code lets read-only commands through.
- The review's labels are Kilo Code's in every preset; DeepSeek Harness's own say "Approve" and "Keep planning".
- Under `every-turn` the reminder is logged, as every model-visible message is (DECISIONS X4); Kilo Code does not persist it.
- Only the lead and its subagents reach the client; a second root agent's review fails with the no-reviewer error.
