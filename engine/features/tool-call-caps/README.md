# tool-call-caps

## What it does

Caps how many times a tool may run in one turn, answers a call past its cap with a notice instead of running it, and makes the model answer (step-limit's final pass) after a cap that says so, or after several steps in a row whose calls were all refused.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `toolCaps` | rules `{ tools: [pattern], max: 1–1000, then: "notice" \| "final-answer" }` | Unsloth Studio's caps | `[]` | `[]` | Unsloth Studio's caps |
| `maxFruitlessSteps` (advanced) | number 1–100, or `null` for no limit | 3 | no limit | no limit | 2 |

Unsloth Studio's caps are `{ tools: ["render_html"], max: 1, then: "final-answer" }` and `{ tools: ["knowledge_search"], max: 3, then: "notice" }`: Unsloth Studio caps its `search_knowledge_base` and `search_conversation` together, which are `knowledge_search`'s two scopes here. The engine has no `render_html` yet, so that cap waits for it.

```js
options: { "tool-call-caps": { toolCaps: [{ tools: ["web_*"], max: 5, then: "notice" }], maxFruitlessSteps: 2 } }
```

- A pattern matches a whole tool name; `*` stands for any run of characters. The first cap whose patterns match a tool applies, and all the tools one cap matches share its count. Counts start again at each turn.
- A call past its cap is not run. Its result is `Error: ` and the cap's text: Unsloth Studio's for `render_html` and the knowledge-base searches, and otherwise `This call was not run because <tool> may run at most <n> times in a turn, and it already has. Continue with the results you have, and do not call <tool> again this turn.` With `then: "final-answer"`, the next request is step-limit's final pass (`tool_choice: "none"`).
- After `maxFruitlessSteps` steps in a row that called tools and ran none (every call refused by a cap, the environment, a permission, or another feature), the last result of that step ends with step-limit's `BUDGET_EXHAUSTED_NUDGE`, and the next request is the final pass.

Behaviors: `past-cap-not-run`, `reset-each-turn`, `final-answer-forces-final-pass`, `shared-cap`, `fruitless-forces-final-pass` (see [`feature.mjs`](feature.mjs)).

## How it works

[`rule.mjs`](rule.mjs) holds the texts and the plain functions `matches`, `capIndex`, `decide`, `nextFruitless`, and `fruitlessForcesFinal`. [`plugin.mjs`](plugin.mjs), at the root, keeps per session the turn, each cap's count, the run of fruitless steps, and the current step's calls, dropped on `agent/disposed`:

| Hook | What it does |
|---|---|
| `agent/pre-step` | Starts the counts at a new turn and the step's tally at each step |
| `tools/pre-execute` | Refuses a call past its cap; counts a call the rest of the chain allows |
| `tools/execute` | Notes that a tool ran in the step |
| `session/event` | Reads how many calls the model's answer holds |
| `tools/post-execute` | After the step's last result, extends or ends the fruitless run, and at the limit appends the budget notice and forces the final pass |

The final pass is step-limit's: the plugin injects `littlewhaleFinalPass` and calls `force(agent)`. Nested calls of a program (`run_code`) are not counted.

## What it took from which project

Unsloth Studio (AGPL-3.0): the `render_html` one-shot and its text (`studio/backend/core/inference/tool_loop_controller.py`), the knowledge-base search cap of 3 per turn and its text (`tool_call_parser.py`), and the provider loop's `_MAX_FRUITLESS_TURNS = 2` (`studio_tool_loop.py`), which the `unsloth` preset keeps; the `littlewhale` preset allows 3, so nothing ends an agent's use of tools before its third refused step in a row. Neither DeepSeek Harness nor Kilo Code caps tools; their presets have no caps.

## Limits

- A call past its cap is an error result (`Error: …`), where Unsloth Studio's no-op is not; DeepSeek Harness's only way not to run a call is a denial.
- The fruitless notice goes on the last tool result of the step; Unsloth Studio's provider loop sends it as a user message.
- The options apply to every agent of the node.
