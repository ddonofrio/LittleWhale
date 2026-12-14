# reminders

## What it does

Puts texts of your own before an agent's model at moments you choose: the start of the agent's session, after a call of a tool, after a failed call, when the step limit warns that steps are few, or at the first call that takes the context past a share of the window. The texts are the option's, never the feature's, so the words a model reads at those moments can be changed per agent without changing code.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `reminders` (may differ per agent) | rules `{ when, text, tool, percent }` | none | none | none | none |

```js
options: { reminders: { reminders: [] } },
agentOptions: {
  coder: { reminders: { reminders: [
    { when: "after-tool", text: "Run the tests before you edit again.", tool: "edit", percent: 0 },
    { when: "context-over", text: "Write what is done to notes.md and hand the rest on.", tool: "", percent: 70 },
  ] } },
},
```

Every rule holds the four fields; a moment ignores the fields it does not use.

| `when` | The text is put before the model | Uses |
|---|---|---|
| `session-start` | appended, after a blank line, to the person's message the session's first step enters, or as a user message of its own when that step enters none; once per session, never on a resumed one | |
| `after-tool` | after each call of `tool` that did not fail; with `tool` empty, after every such call | `tool` |
| `after-tool-error` | after each call of `tool` whose result is an error; with `tool` empty, after every failed call | `tool` |
| `steps-left` | after the last call of the step after which exactly `step-limit.stepsLeftNotice` steps remain, counted as `step-limit.stepCounting` counts; once per turn, never during a final pass, and never without a step limit or without that notice | |
| `context-over` | after the first call after which the context is over `percent` of the model's window; once per session for each rule | `percent` (0 to 100) |

After a call, the text goes where `nudges.noticePlacement` says: appended, after a blank line, to the call's result (`tool-result`, also when the nudges feature is not mounted), or as a user message after the step's results (`user-message`). The texts of the rules due at one moment are joined, in their order, by a blank line; a rule whose text is blank adds nothing. A call refused by a harness notice (a skipped repeat, a cap) is neither a call that ran nor one that failed.

An agent's own rules, in `agentOptions`, replace the harness's for that agent; an agent without its own takes the harness's.

Behaviors: `session-start`, `after-tool`, `after-tool-error`, `steps-left`, `context-over-once`, `user-message-placement` (see [`feature.mjs`](feature.mjs)).

## How it works

[`rules.mjs`](rules.mjs) holds the moments (`WHEN`), `rulesAt` (the rules due at a moment, by tool after a call), `reminderText`, `overShare`, and `isFailed`. [`feature.mjs`](feature.mjs) compiles each agent's rules by preset id, the harness's, the placement, and the step limit's options (the harness's and each agent's own `maxSteps` and `stepsLeftNotice`), and mounts nothing when no agent has a rule. [`plugin.mjs`](plugin.mjs) is mounted at the root and keeps one entry per session in its closure, dropped on `agent/disposed`.

| Hook | What it does |
|---|---|
| `agent/pre-step` | At the session's first step, appends the `session-start` texts; when the agent has a `steps-left` rule, counts the step with the step limit's own rule ([`../step-limit/rule.mjs`](../step-limit/rule.mjs)) |
| `session/event` | Reads how many calls the model's answer holds, to find the step's last result |
| `tools/pre-execute`, `tools/execute` | Notes that the model called a tool, and that one ran, for the count of steps |
| `tools/post-execute` | Adds the texts of `after-tool` or `after-tool-error`, of `steps-left` on the step's last result, and of each `context-over` rule whose share the context passed, measured with the call's result through `littlewhaleTokenBudget`, with [`notices.mjs`](../nudges/notices.mjs) `withNotice` |

`context-over` needs the token-budget feature, which knows the window and measures the context; without it, or with a window the model does not declare, it never fires. `steps-left` needs the step-limit feature in the definition.

## What it took from which project

LittleWhale's own. DeepSeek Harness, Kilo Code, and Unsloth Studio write their reminders' texts in code; a text of one's own at a moment is otherwise a lifecycle hook's `additionalContext`, which runs a command.

## Limits

- `steps-left` counts steps beside the step limit with the same rule, but does not see a final pass another feature forces (tool-call-caps, repeated-calls); before such a pass it may still send its text where the step limit would have stopped warning.
- `context-over` measures the context with the call's result as the token budget estimates it: the results of earlier calls of the same step may not be counted yet, and a resumed session may send a rule's text again.
- Under `user-message`, DeepSeek Harness puts the text after all the tool results of the step, not right after the call it follows.
