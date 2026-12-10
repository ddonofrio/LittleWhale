# step-limit

## What it does

Limits the steps of a turn, decides which steps count, and brings the model to answer when they run out: with Kilo Code's last-step prompt, or with Unsloth Studio's final pass, a request whose tools cannot be called, then one without tools, and a turn that ends without an answer if the model still asks for a tool. It also runs the final pass other features force (tool-call-caps).

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `maxSteps` | number 0–10000, or `null` for no limit | 30 | no limit | no limit | 50 |
| `stepCounting` (advanced) | `requests` \| `tool-rounds` | `tool-rounds` | `requests` (inert) | `requests` | `tool-rounds` |
| `stepLimitAction` | `prompt` \| `final-pass` | `final-pass` | `prompt` (inert) | `prompt` | `final-pass` |

```js
options: { "step-limit": { maxSteps: 20, stepCounting: "tool-rounds", stepLimitAction: "final-pass" } }
```

- **Counting.** `requests`: every model request is a step. `tool-rounds`: a step counts only when at least one tool ran in it, so steps whose calls were all refused, nudges, and continuations do not use the budget. `maxSteps: 0` counted in tool rounds turns tools off: every request goes without tools.
- **`prompt`** (Kilo Code: `isLastStep = step >= maxSteps`). Every step at or past the limit gets a user message holding `MAX_STEPS_PROMPT`; the tools stay, and nothing stops a model that keeps calling them.
- **`final-pass`** (Unsloth Studio). Once the counted steps reach `maxSteps`, the last tool result of the step that used the budget ends with `BUDGET_EXHAUSTED_NUDGE`, and the next request keeps the tools with `tool_choice: "none"`. A reply that still calls a tool is not run: each call's result is `Error: ` and `FINAL_ANSWER_RETRY_NUDGE`, and one more request follows without tools. If that reply calls a tool too, it is not run, and the turn ends with the answer's `reason` `tool-limit-no-answer` and its `text` `FINAL_ANSWER_TOOL_LIMIT_MESSAGE`.

The texts, in [`rule.mjs`](rule.mjs):

- `MAX_STEPS_PROMPT`: `CRITICAL - MAXIMUM STEPS REACHED` … `Any attempt to use tools is a critical violation. Respond with text ONLY.` (Kilo Code's, whole)
- `BUDGET_EXHAUSTED_NUDGE`: `You have used all available tool calls. Based on everything you have found so far, provide your final answer now. Do not call any more tools.`
- `FINAL_ANSWER_RETRY_NUDGE`: `Tools are no longer available. Write your answer now from the results above, in plain text.`
- `FINAL_ANSWER_TOOL_LIMIT_MESSAGE`: `The model asked for another tool after its tools ran out, so it gave no answer. Ask again, or raise Max Tool Calls Per Message if it hit that limit.`

Behaviors: `prompt-at-limit`, `prompt-no-hard-stop`, `no-op-steps-not-counted`, `final-pass-tool-choice-none`, `final-pass-retry-without-tools`, `final-pass-no-answer`, `zero-tools-off` (see [`feature.mjs`](feature.mjs)).

## How it works

[`rule.mjs`](rule.mjs) is a state machine of one agent's turn: `startTurn`, `enterStep` (counts the previous step, moves `normal` → `final` → `retry`, or ends the turn), `refusal`, `requestFields`, and `budgetSpentByStep`. [`plugin.mjs`](plugin.mjs) is mounted at the root, so it serves every agent, and keeps one state per session in its closure, dropped on `agent/disposed`:

| Hook | What it does |
|---|---|
| `agent/pre-step` | Counts the step, adds `MAX_STEPS_PROMPT` as a logged user message (source `littlewhale-step-limit`), starts the final pass, or rejects the step to end the turn |
| `llm/stream` | Sets the request field `toolChoice: "none"` (final pass) or `dropTools: true` (retry, tools off) with `littlewhale.request`, around every attempt so a retried request carries it; the gateway's request-fields transform writes it |
| `tools/pre-execute` | Refuses every top-level call once the tools are gone |
| `tools/execute` | Notes that a tool ran in the step |
| `session/event` | Reads how many calls the model's answer holds, to find the step's last result |
| `tools/post-execute` | Appends `BUDGET_EXHAUSTED_NUDGE` to the last result of the step that used the budget |

Records `plugin:littlewhale/step-limit`: `{ kind: "final-pass", turn, step, counted }` when a final pass starts, and `{ kind: "no-answer", turn, step, turnEnd: { reason: "tool-limit-no-answer", text } }` before a turn it ends, which [`host/answer.mjs`](../../host/answer.mjs) turns into the answer's reason and text.

The plugin provides the service `littlewhaleFinalPass`: `force(agent)` makes the agent's next step a final pass, under either action. tool-call-caps uses it. Nested calls of a program (`run_code`) are neither counted nor refused.

## What it took from which project

- Kilo Code: `MAX_STEPS_PROMPT` (`packages/core/src/session/runner/max-steps.ts`) and its placement on every step at or past the limit (`packages/opencode/src/session/prompt.ts`).
- Unsloth Studio: counting rounds in which a real tool ran, 0 turning tools off, the final pass with `tool_choice: "none"` and its retry without tools, and the three texts (`studio/backend/core/inference/tool_call_parser.py`, `llama_cpp.py`).
- DeepSeek Harness has no step limit; its preset reproduces that with no limit.

## Limits

- The last-step prompt and the final-pass notices are logged (model-visible means logged), so under `prompt` every step past the limit adds another copy of the prompt to the conversation, where Kilo Code sends only one with each request.
- `tool_choice` and dropping tools are applied by the gateway to OpenAI Chat Completions requests only. On another route the final pass and its retry keep the tools (the gateway notes that the field was not sent); calls are still refused, and the turn still ends as `tool-limit-no-answer`.
- Refusals are errors (`Error: …`): DeepSeek Harness has no other way to answer a call without running it, so other features that react to errors (nudges) may add to them.
- The options apply to every agent of the node; there is no per-agent limit.
