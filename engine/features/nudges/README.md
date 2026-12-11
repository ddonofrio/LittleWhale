# nudges

## What it does

Nudges a model that says what it will do but calls no tool, and a model whose tool call failed; and decides, for every feature, where a notice the harness adds after a tool call goes.

- **Act nudge.** A short reply with no tool call that announces an action ("I'll search for the file now.") is answered with a user message asking the model to call one of its tools now, or give its final answer. A reply that after a nudge only stalls again is not shown as the answer.
- **Tool-error nudge.** A tool result that begins with an error is followed by a sentence asking the model to try a different approach.
- **Notice placement.** A notice that follows a tool call goes into that tool result, or into a user message of its own.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `actNudge` | toggle | on | off | off | on |
| `toolErrorNudge` | toggle | on | off | off | on |
| `noticePlacement` | select `tool-result` \| `user-message` | `tool-result` | `user-message` | `user-message` | `tool-result` |

```js
options: { nudges: { actNudge: true, toolErrorNudge: true, noticePlacement: "tool-result" } }
```

The texts the model reads, from [`rules.mjs`](rules.mjs):

- act nudge: `You have access to enabled tools. If a tool is needed to satisfy the user's request or complete the action you described, call read or grep now. If no tool is needed, provide the final answer and follow the user's requested format.` (the agent's tools, joined with "or")
- tool-error nudge, appended after a blank line: `The tool call encountered an issue. Please try a different approach or rephrase your request.`

The act nudge is sent when every one of these holds: the agent has tools; the reply has no tool call, is under 2,000 characters, matches the intent pattern (`I'll`, `I will`, `let me`, `first, I`, `step 1: read`, `here's my plan`, `now I`, …, but not `I will not`, `let me know`, or an offer of help), and holds no finished piece of work (a closed code fence, a whole HTML or SVG page); it is not, word for word, the stall the last nudge answered; and the turn has had fewer than three nudges before any tool ran, or none after one ran.

After a nudge, a reply that gets no nudge itself is hidden when it is a stall: a sentence that says the model must use a tool ("I need to use the search tool.") with nothing it turns to after it, or the same announcement again. A reply with answer words ("final answer", "here is", "in summary", "the answer is") is always kept. The answer is then the reply the nudge answered, and the client gets a `notice` event:

`The model's reply after the nudge only announced a tool call again, so it is not shown as the answer.`

The error prefixes are `Error:`, `Error `, `Search failed`, `Execution error`, `Blocked:`, `Exit code`, `Failed to fetch`, `Failed to resolve`, and `No query provided`, after leading spaces. DeepSeek Harness writes every failed tool result as `Error: …`.

### For other features: where notices go

[`notices.mjs`](notices.mjs) is the one place that decides where a notice after a tool call goes. A feature that tells the model something in `tools/post-execute` imports it:

| Export | Use |
|---|---|
| `placementOf(definition)` | In a feature's `compile`: the definition's `nudges.noticePlacement`, passed to the plugin in its config |
| `withNotice({ decision, result, text, placement, message })` | In `tools/post-execute`, after `await next()`: the decision with the notice appended to the result the model reads, or added to `additionalContexts` as a user message. `text` carries its own leading blank line; `message(text)` makes the user message (with DeepSeek Harness's `createUserMessage`) |
| `NOTICE_INFO_NAME` | The `info.name` of a `tools/pre-execute` refusal that is a harness notice (a skipped repeat, a cap): such a result gets no tool-error nudge and does not count as a tool that ran |
| `isNoticeResult(result)`, `resultText(decision, result)`, `appendText(content, text)` | Helpers the above are built on |

A notice with no tool result to follow, such as the act nudge after a reply with no tool call, is always a user message.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted at the root, so it sees every agent; [`feature.mjs`](feature.mjs) gives it each agent's tools by preset.

| Hook | What it does |
|---|---|
| `agent/pre-step` | Starts the agent's turn state over on a new turn |
| `tools/post-execute` | Notes that a tool ran (not for harness notices, refusals at approval, or calls a program made), which clears the remembered stall; appends the tool-error nudge with `withNotice` |
| `agent/turn-stopping` | Reads the last assistant message; steers the act nudge into the same turn (`agent.steer`), or after a nudge hides a stall |

A hidden stall is a `plugin:littlewhale/nudges` record `{ kind: "suppressed", turn, turnEnd: { reason: "completed", text } }`, whose `turnEnd` the host's [answer](../../host/answer.mjs) reads; the session log keeps the hidden reply. Every nudge is in the log: the act nudge as a user message, the tool-error nudge in the tool result or as a user message.

## What it took from which project

From Unsloth Studio (AGPL-3.0, commit `2453070`), ported into [`rules.mjs`](rules.mjs):

- `studio/backend/core/inference/tool_call_parser.py`: `INTENT_SIGNAL` and its parts, `MAX_ACT_REPROMPTS`, `REPROMPT_MAX_CHARS`, `TOOL_ERROR_PREFIXES`, `TOOL_ERROR_NUDGE`, `reprompt_to_act_message`, `_normalize_for_repeat`, `is_reprompt_restatement`.
- `studio/backend/core/inference/llama_cpp.py`: `_HAS_ANSWER_ARTIFACT`, `_FORCED_PLAN_INTENT`, `_FINAL_ANSWER_SIGNAL`, `_ANSWER_PIVOT`, `_should_suppress_forced_no_tool_output`, and the conditions and counters of the nudge in the GGUF tool loop.
- Placing notices in the last tool result, from `_attach_internal_feedback_to_tool_result`.

`user-message` is how DeepSeek Harness (`additionalContexts`) and Kilo Code (reminders as user messages) add their notices. The `unsloth` preset has the act nudge on, as Studio's interface sends `nudgeToolCalls`.

## Limits

- The answer-artifact test does not port Unsloth's refinements: an empty page skeleton or a blank fence counts as an answer, and an unclosed fence after a closed one is not looked for.
- `\w` in the ported patterns is ASCII, where Python's is Unicode.
- Unsloth's exceptions for a `render_html` already done and for results that only the user can unblock are not ported; the engine has neither yet.
- The tool-error nudge reads the text of the result. A tool whose failure does not begin with one of the prefixes gets no nudge.
- Under `user-message`, DeepSeek Harness puts notices after all the tool results of the step, not right after the one they follow.
