# repeated-calls

## What it does

Watches for an agent making the same tool call again, and then reminds the model, asks the user, or skips the call with a notice. Apart from that, and whether or not repeats are watched, when the same call keeps failing and is made again, the call is denied and its tool is taken from the agent for a while. Two calls are the same when the tool and its arguments are the same, whatever the order of the arguments' keys.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `repeatDetection` | select `off` \| `consecutive` \| `earlier-success` | `off` | `consecutive` | `consecutive` | `earlier-success` |
| `repeatAction` | select `remind` \| `ask` \| `skip` | `remind` | `remind` | `ask` | `skip` |
| `repeatThresholds` | rules `{ count }`, each 2 to 1000 | `[3]` | `[3, 5, 8]` | `[3]` | `[2]` |
| `repeatForceFinalAfter` | number 1 to 100, or no limit | no limit | no limit | no limit | 2 |
| `repeatFailedTakeAwayAt` | number 2 to 100, or no limit | 3 | no limit | no limit | no limit |
| `repeatTakeAwayFor` | select `until-another-tool` \| `rest-of-turn` | `until-another-tool` | `until-another-tool` | `until-another-tool` | `until-another-tool` |
| `repeatIgnore` | list of tool names, `*` a wildcard | `todo_write`, `wait_agent`, `job_output`, `terminal_read`, `terminal_send`, and Unsloth's list | none | none | `browser_*`, `computer`, `generate_image`, `generate_video`, `generate_audio`, `mcp_tool_search` |

The first four options watch calls that repeat one that succeeded or the one just before; `repeatFailedTakeAwayAt` and `repeatTakeAwayFor` take a tool after the same call keeps failing; `repeatIgnore` holds for both. The two are separate: under `littlewhale`, `repeatDetection` is `off`, so a call identical to one that succeeded runs every time, however often it is made, with no notice, reminder, or record, and the one denial for repeating is the take-away at the third identical failing call. Its other values (`remind` at 3, no forced final answer) apply only if a person turns detection on, and even then never refuse a call that succeeded.

```js
options: { "repeated-calls": { repeatDetection: "consecutive", repeatAction: "remind", repeatThresholds: [{ count: 3 }, { count: 5 }, { count: 8 }] } }
```

**What counts.**

- `consecutive`: the run of identical calls the agent made in a row, across the steps of a turn. A user message starts it over; a different call starts a new run.
- `earlier-success`: the calls whose identical twin already succeeded in this turn, in a row or not. A failed call does not count as an earlier success. After a call that does new work in the environment (a command, an edit, a write, a patch, or a tool of an MCP server, the first time it is made with those arguments), the earlier successes of the workspace tools (`bash`, `pwsh`, `python`, `edit`, `write`, `apply_patch`, `read`, `read_image`, `glob`, `grep`, `enter_worktree`, `exit_worktree`, `mcp__*`) are stale, so the same command runs again after an edit, while the same edit made twice does not. A second identical call in the same response is skipped at once. A call of `web_search` or `skill` whose earlier result was dropped from the agent's messages runs once more.

Tools in `repeatIgnore` neither count nor break a run. Calls a program makes through `run_code` are not counted.

**What happens.** `count` is the number of times the same call has been made, this one included.

| `repeatAction` | At | Effect |
|---|---|---|
| `remind` | each threshold | The call runs. At the first threshold the gentle reminder follows it, at the later ones the detailed reminder, where `nudges.noticePlacement` says |
| `ask` | the first threshold and every count after it | The user is asked, through an `interaction` of kind `approval`. Allowed, the call runs. Refused, or with no client able to answer, it does not run and the turn ends `blocked` |
| `skip` | the first threshold and every count after it | The call does not run; its result is the duplicate notice. After `repeatForceFinalAfter` skips of one call, the notice asks for the final answer, and the next request is the step limit's final pass |

**A tool taken after failing calls.** Whatever `repeatDetection` is, `off` included, when an identical call failed every time it was executed in a row and is made the `repeatFailedTakeAwayAt`-th time, that call is denied and its tool is taken from the agent: at 3, the call runs twice and fails, and the third is denied. A failed call made again otherwise runs again, since a retry may be legitimate. Only executions count: a call refused before it ran (a permission or approval refusal, a tool cap, a skipped repeat, this rule's own denial) or one whose arguments its tool refused (`INVALID_ARGS`, the malformed-call breaker's) belongs to the rule that refused it, and neither adds to the count nor starts it over, so the two rules do not hide each other's loops; a model that alternates a refused call and a failing one still has the failing one taken, and steps of refused calls alone are `tool-call-caps.maxFruitlessSteps`'s. "In a row" is counted over the executed calls that are not in `repeatIgnore`: another call executed in between, a call that succeeds, or a user message starts the count over, and a tool in `repeatIgnore` is never taken. While a tool is taken, every call of it, with any arguments, is denied with the taken notice. Under `until-another-tool` the tool is back once a call of another tool is executed (one in `repeatIgnore` too); under `rest-of-turn` it is back at the next turn; under both, a user message or a new turn gives it back. The tools a request offers do not change, so the provider's cached prompt stays valid. A denial is not a skipped repeat: it does not count toward `repeatForceFinalAfter`. It is a refused call, so `tool-call-caps.maxFruitlessSteps` counts its step as one whose calls were all refused: with LittleWhale's values (3 and 3), a model that makes the same failing call again and again runs it twice, is denied the third, and is brought to the final pass after the fifth, its third refused step: the sixth request is the final pass.

The texts, from [`rules.mjs`](rules.mjs):

- gentle reminder: `You are repeating the exact same tool call with identical arguments. Carefully analyze the previous result before calling again: if the task is not complete, try a different approach or different arguments instead of repeating the call.`
- detailed reminder: `Repeated tool call detected:` then `- tool: read`, `- consecutive_calls: 5`, `- arguments: {"file_path":"a.txt"}` (at most 500 characters), then `The repeated calls are not making progress. Do not call this tool with these exact arguments again. Inspect the latest result and choose a different action, different arguments, or finish the task if enough evidence has been gathered.`
- duplicate notice: `One earlier request to call tool 'read' in this batch was not executed because an identical call had already completed successfully and nothing has changed since, so its result above still holds. Do not repeat the same tool call. Answer from the results you have; call a different tool only if it would return information you do not have yet.` When the earlier result was dropped from the messages, the middle reads `but its result was dropped to save space; do not guess it.`; when the final answer is asked for, the end reads `Provide the final answer now without calling more tools.`
- taken notice: `Tool 'read' is taken away: the same call of it failed 2 times in a row and was made again. This call was not run, and 'read' is not available until you use another tool. Use another tool, or answer with what you have.` Under `rest-of-turn`, `until you use another tool` reads `for the rest of this turn`; at a limit of 2, `failed 2 times in a row` reads `failed once`.
- the approval's reason: `Continue after repeated failures: read was called 3 times in a row with the same input {"file_path":"a.txt"}. This keeps the session running despite repeated failures.`

## How it works

[`plugin.mjs`](plugin.mjs) is mounted at the root, so it sees every agent. The rules keep one plain state object per agent ([`rules.mjs`](rules.mjs): `startStep`, `beforeCall`, `afterCall`, `toolRan`).

| Hook | What it does |
|---|---|
| `agent/pre-step` | Tells the state a step starts: a new turn starts the turn's records over, a user message among the new messages starts the run over. A turn whose repeat was refused at approval is ended here with `reject`, which DeepSeek Harness reports as `blocked` |
| `tools/pre-execute` | Counts the call. A skip is a `deny` whose error info is `{ name: "LittleWhaleNotice", code: "DUPLICATE_CALL" }`; a call of a taken tool, or the one that takes it, a `deny` with the code `TOOL_TAKEN_AWAY`. An ask lets the other rules decide first and, if they allow the call, returns `ask`, which DeepSeek Harness's approval channel sends to the host |
| `tools/execute` | Notes that a call reached its tool, so that, under `until-another-tool`, it gives the other taken tools back |
| `tools/post-execute` | Gives a skip or a denial of a taken tool its notice as the whole result (DeepSeek Harness writes a refusal as `Error: …`; the notice is not worded as an error), notes a refused ask, records how a call that ran ended, and adds a reminder with [`withNotice`](../nudges/notices.mjs) |

The denial that takes a tool writes a `plugin:littlewhale/repeated-calls` record `{ kind: "take-away", tool, turn, count }`, and its return `{ kind: "give-back", tool, turn }`. The plugin is mounted when `repeatDetection` is not `off` or `repeatFailedTakeAwayAt` has a limit.

When skips reach `repeatForceFinalAfter`, the plugin writes a `plugin:littlewhale/repeated-calls` record `{ kind: "force-final", tool, turn }` and calls `force(agent)` on the step-limit feature's `littlewhaleFinalPass` service, looked up when needed so that the plugin does not wait for it.

## What it took from which project

- DeepSeek Harness (MIT), `packages/guard/repeat-tool-reminder/src/index.ts`: canonical arguments, wildcard patterns, the consecutive chain and its reset on a user message, the two reminders and the preview of arguments.
- Kilo Code (MIT, commit `7c44bcc`), `packages/opencode/src/session/processor.ts` and `src/cli/cmd/run/permission.shared.ts`: the doom-loop question on three identical calls, and its wording.
- Unsloth Studio (AGPL-3.0, commit `2453070`), `studio/backend/core/inference/tool_loop_controller.py` and `llama_cpp.py`: the earlier successes, the duplicate notice and its variants, the staleness after new work, the rerun of a dropped result, `duplicate_noop_limit`, and the collapse of identical calls in one batch.

## Limits

- Kilo Code asks when the last three tool calls of one response are identical; here, as decided, the run spans the steps of a turn.
- A skipped repeat is a refusal in DeepSeek Harness's log (`isError: true`); the model reads the notice alone.
- The workspace tools are named here, not declared by their families. `read`, `glob`, and `grep` are added to Unsloth's list so that a file read again after an edit is read again, and the worktree tools because they change the folder the others work in.
- Under `consecutive`, a call refused by a rule that decides before this one is not counted; DeepSeek Harness's own reminder counts it.
- The rerun of a dropped result is unit-tested only: the engine does not yet drop tool results from an agent's messages.
- `littlewhale` adds the terminal's polling tools and Unsloth's repeatable tools to the report's list of polling tools, so that terminal reads and keystrokes, browser and computer actions, and media generators are never taken away for failing again, nor skipped or reminded when a person turns detection on.
