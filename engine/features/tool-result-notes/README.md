# tool-result-notes

## What it does

Adds a note to a tool result in two cases: when a tool has returned the very same result several times in a row, the model is told it will not change; when a result came back empty because the context window had no room for it, the model is told that reading again will not help. Neither stops the call or the turn.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `identicalResultLimit` | number 2 to 100, or no limit | 3 | no limit | no limit | 3 |
| `noRoomNote` | toggle | on | off | off | on |

```js
options: { "tool-result-notes": { identicalResultLimit: 3, noRoomNote: true } }
```

The notes, from [`rules.mjs`](rules.mjs), appended after a blank line:

- `[read returned exactly this 3 times; it will not change. Continue from what you have, in parts if needed, and finish the task.]`
- `[No room in the window for this result, so read returned nothing usable. Re-reading will not help. Continue from what you have, and deliver the work in parts if it will not fit at once.]`

**Identical results.** Two results are the same when the tool, the result's text, and the arguments (keys in any order) are the same. A result that is the window's notice (it holds `chars for the model;` or `no context room left`), or that had no room, is the same for any arguments. At `identicalResultLimit` in a row the note is added and the count starts over, so with 3 the third and the sixth get it.

**No room.** The room is the agent's model's context window less the tokens of the request that asked for the call and of the answer that made it. A result had no room when that is under 64 tokens and the result is empty or the window's notice; a short result such as `OK` may be complete, so it gets no note.

Both notes go where `nudges.noticePlacement` says: in the tool result, or as a user message of their own.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted at the root, so it sees every agent; it is not mounted when there is no limit and the no-room note is off. Its state is per session: the identical-result counter, the usage of the last answer (`session/event`, `assistant/message`), and the model of the last request (`llm/stream`). [`feature.mjs`](feature.mjs) gives it every agent's models with their context windows.

On `tools/post-execute` it reads the tool's own result, adds the no-room note, counts the result, and adds the identical-result note, each with [`withNotice`](../nudges/notices.mjs). Calls refused at approval, harness notices (such as a skipped repeat), and calls a program made through `run_code` are left alone.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit `2453070`): `starved_result_message` and `repeated_result_message` in `studio/backend/core/inference/tool_call_parser.py`; `_MAX_IDENTICAL_TOOL_RESULTS`, `_MIN_USEFUL_RESULT_TOKENS`, the window-notice markers, and the no-progress guard's key in `studio/backend/core/inference/llama_cpp.py`. DeepSeek Harness and Kilo Code have neither note.

## Limits

- The result of a job that is still running, such as a `job_output` with no new output, is not counted as a repeat: it will change.
- Unsloth knows the room before the call from its own per-result budget. Here it is estimated from the last answer's usage, until the context features give each result its budget; a model whose window the definition does not give gets no no-room note.
- The window-notice markers are Unsloth's; the engine's own cut notices do not hold them yet.
- With repeated-calls skipping repeats (`earlier-success`, `skip`), identical calls rarely run three times in a row; the note matters most with other repeat settings and for results that come back the same for different reasons.
