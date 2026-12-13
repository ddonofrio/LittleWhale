# step-limit

## What it does

Limits the steps of a turn, decides which steps count, warns the model a few steps before the limit, and brings the model to answer when they run out: with Kilo Code's last-step prompt, or with Unsloth Studio's final pass, a request whose tools cannot be called, then one without tools, and a turn that ends without an answer if the model still asks for a tool. It also runs the final pass other features force (tool-call-caps, repeated-calls).

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `maxSteps` (may differ per agent) | number 0–10000, or `null` for no limit | 30 | no limit | no limit | 50 |
| `stepCounting` (advanced) | `requests` \| `tool-rounds` | `tool-rounds` | `requests` (inert) | `requests` | `tool-rounds` |
| `stepLimitAction` | `prompt` \| `final-pass` | `final-pass` | `prompt` (inert) | `prompt` | `final-pass` |
| `stepsLeftNotice` (may differ per agent) | number 1–100, or `null` for none | 5 | none | none | none |

```js
options: { "step-limit": { maxSteps: 20, stepCounting: "tool-rounds", stepLimitAction: "final-pass", stepsLeftNotice: 5 } }
```

`maxSteps` and `stepsLeftNotice` may differ per agent. An agent's own value, in `agentOptions`, replaces the harness's for that agent's turns, whether it runs as a root agent or as a subagent, and `null` there is no limit (or no notice) even under a harness that has one; an agent without its own value takes the harness's. Each agent counts its own steps against its own limit: a subagent's steps are not its caller's. What counts as a step and what happens at the limit are the same for every agent: they say how the harness treats a budget, and a swarm whose agents stopped in different ways would be harder to read than one whose agents only stop at different points.

```js
options: { "step-limit": { maxSteps: 40, stepCounting: "tool-rounds", stepLimitAction: "final-pass" } },
agentOptions: {
  coordinator: { "step-limit": { maxSteps: 10 } },
  scout: { "step-limit": { maxSteps: 30, stepsLeftNotice: 8 } },
  coder: { "step-limit": { maxSteps: 100 } },
},
```

- **Counting.** `requests`: every model request is a step. `tool-rounds`: a step counts only when at least one tool ran in it, so steps whose calls were all refused, nudges, and continuations do not use the budget. `maxSteps: 0` counted in tool rounds turns tools off: every request goes without tools.
- **Steps left** (LittleWhale's own; no source project has it). When, counted as `stepCounting` counts, exactly `stepsLeftNotice` steps remain after a step, the last tool result of that step gets `stepsLeftText(n)`, where `nudges.noticePlacement` says: appended to the result (`tool-result`, the default when the nudges feature is not mounted) or as a user message after the step's results (`user-message`). It is sent at most once per turn, never during a final pass (so a final pass another feature forces earlier may leave it unsent), and not at all without a limit or when the limit is not larger than the notice, since a turn that short would open with it. A small model cannot count its own calls, and the final pass's notice comes when its tools are already gone; this one comes while it can still save its work.
- **`prompt`** (Kilo Code: `isLastStep = step >= maxSteps`). Every step at or past the limit gets a user message holding `MAX_STEPS_PROMPT`; the tools stay, and nothing stops a model that keeps calling them.
- **`final-pass`** (Unsloth Studio). Once the counted steps reach `maxSteps`, the last tool result of the step that used the budget ends with `BUDGET_EXHAUSTED_NUDGE`, and the next request keeps the tools with `tool_choice: "none"`. A reply that still calls a tool is not run: each call's result is `Error: ` and `FINAL_ANSWER_RETRY_NUDGE`, and one more request follows without tools. If that reply calls a tool too, it is not run, and the turn ends with the answer's `reason` `tool-limit-no-answer` and its `text` `FINAL_ANSWER_TOOL_LIMIT_MESSAGE`.

The texts, in [`rule.mjs`](rule.mjs):

- `MAX_STEPS_PROMPT`: `CRITICAL - MAXIMUM STEPS REACHED` … `Any attempt to use tools is a critical violation. Respond with text ONLY.` (Kilo Code's, whole)
- `BUDGET_EXHAUSTED_NUDGE`: `You have used all available tool calls. Based on everything you have found so far, provide your final answer now. Do not call any more tools.`
- `FINAL_ANSWER_RETRY_NUDGE`: `Tools are no longer available. Write your answer now from the results above, in plain text.`
- `stepsLeftText(n)`: `You have <n> tool calls left in this turn. Now write or save whatever must outlive the turn, then give your answer.` (LittleWhale's)
- `FINAL_ANSWER_TOOL_LIMIT_MESSAGE`: `The model asked for another tool after its tools ran out, so it gave no answer. Ask again, or raise Max Tool Calls Per Message if it hit that limit.`

Behaviors: `prompt-at-limit`, `prompt-no-hard-stop`, `no-op-steps-not-counted`, `final-pass-tool-choice-none`, `final-pass-retry-without-tools`, `final-pass-no-answer`, `own-limit-per-agent`, `steps-left-notice`, `zero-tools-off` (see [`feature.mjs`](feature.mjs)).

## How it works

[`rule.mjs`](rule.mjs) is a state machine of one agent's turn: `limitsOf` (the harness's options with the agent's own `maxSteps` and `stepsLeftNotice` over them), `startTurn`, `enterStep` (counts the previous step, moves `normal` → `final` → `retry`, or ends the turn), `refusal`, `requestFields`, `budgetSpentByStep`, and `stepsLeftDue`. [`feature.mjs`](feature.mjs) compiles the harness's options, each agent's `maxSteps` and `stepsLeftNotice` by preset id, and the notice placement. [`plugin.mjs`](plugin.mjs) is mounted at the root, so it serves every agent; at the first step of each turn it finds the agent's preset (the `agentPresets` service) and so its limits, and keeps them with one state per session in its closure, dropped on `agent/disposed`. An agent whose preset is unknown takes the harness's limits.

| Hook | What it does |
|---|---|
| `agent/pre-step` | Counts the step, adds `MAX_STEPS_PROMPT` as a logged user message (source `littlewhale-step-limit`), starts the final pass, or rejects the step to end the turn |
| `llm/stream` | Sets the request field `toolChoice: "none"` (final pass) or `dropTools: true` (retry, tools off) with `littlewhale.request`, around every attempt so a retried request carries it; the gateway's request-fields transform writes it |
| `tools/pre-execute` | Refuses every top-level call once the tools are gone |
| `tools/execute` | Notes that a tool ran in the step |
| `session/event` | Reads how many calls the model's answer holds, to find the step's last result |
| `tools/post-execute` | Adds the steps-left notice to the last result of the step after which that many steps remain, where the placement says, or appends `BUDGET_EXHAUSTED_NUDGE` to the last result of the step that used the budget |

Records `plugin:littlewhale/step-limit`: `{ kind: "final-pass", turn, step, counted, maxSteps }` (`maxSteps` is the limit the agent ran under, `null` when it had none and another feature forced the pass) when a final pass starts, and `{ kind: "no-answer", turn, step, turnEnd: { reason: "tool-limit-no-answer", text } }` before a turn it ends, which [`host/answer.mjs`](../../host/answer.mjs) turns into the answer's reason and text.

The plugin provides the service `littlewhaleFinalPass`: `force(agent)` makes the agent's next step a final pass, under either action, whatever the agent's limit. tool-call-caps and repeated-calls use it. Nested calls of a program (`run_code`) are neither counted nor refused.

## What it took from which project

- Kilo Code: `MAX_STEPS_PROMPT` (`packages/core/src/session/runner/max-steps.ts`) and its placement on every step at or past the limit (`packages/opencode/src/session/prompt.ts`).
- Unsloth Studio: counting rounds in which a real tool ran, 0 turning tools off, the final pass with `tool_choice: "none"` and its retry without tools, and the three texts (`studio/backend/core/inference/tool_call_parser.py`, `llama_cpp.py`).
- DeepSeek Harness has no step limit; its preset reproduces that with no limit.
- The steps-left notice and the limit per agent are LittleWhale's own; no source project has them.

## Limits

- The last-step prompt and the final-pass notices are logged (model-visible means logged), so under `prompt` every step past the limit adds another copy of the prompt to the conversation, where Kilo Code sends only one with each request.
- `tool_choice` and dropping tools are applied by the gateway to OpenAI Chat Completions requests only. On another route the final pass and its retry keep the tools (the gateway notes that the field was not sent); calls are still refused, and the turn still ends as `tool-limit-no-answer`.
- Refusals are errors (`Error: …`): DeepSeek Harness has no other way to answer a call without running it, so other features that react to errors (nudges) may add to them.
- Only `maxSteps` and `stepsLeftNotice` may differ per agent; `stepCounting` and `stepLimitAction` apply to every agent of the node.
- The steps-left notice follows `nudges.noticePlacement`; `BUDGET_EXHAUSTED_NUDGE` is always appended to the tool result, as Unsloth Studio does.
- The notice counts steps, and its text calls them tool calls: in tool rounds a step may hold several calls, so a model told it has 2 left may make more than two calls in them.
- An agent's limits are read at the first step of each turn, so a change of preset during a turn takes effect at the next turn.
