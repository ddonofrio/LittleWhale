# tool-call-repair

## What it does

Repairs the tool calls a model gets slightly wrong before they reach DeepSeek Harness: a tool name in the wrong case or with dashes, arguments in Python-ish JSON or with values of the wrong type, arguments that do not parse, calls cut off by the output limit, and calls or results without an id. Arguments that still break the tool's schema come back to the model with an instruction to rewrite them.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `repairToolNames` | select `off`, `case`, `fuzzy` | fuzzy / off / case / fuzzy |
| `repairArguments` | select `fail-turn`, `report`, `heal` | heal / fail-turn / report / heal |

```js
options: { "tool-call-repair": { repairToolNames: "fuzzy", repairArguments: "heal" } }
```

- `case` lowercases a name not offered when the lowercase one is (Kilo Code). `fuzzy` also matches names that differ only in case, spaces, or `-` versus `_`, when exactly one offered tool matches and it is not execution-class (`bash`, `write`, `edit`, `mcp__…`); a `web_fetch`-like name with a URL goes to `web_search` when that is offered (Unsloth Studio). `off` leaves names; an unknown one gets DeepSeek Harness's `unknown tool "X"` error.
- `fail-turn` leaves arguments as sent: text that is not JSON ends the turn with `MALFORMED_RESPONSE` (DeepSeek Harness).
- `report` gives a call whose arguments are not a JSON object an error result: `The X tool was called with invalid arguments: <why>.` and `Please rewrite the input so it satisfies the expected schema.` (Kilo Code). The turn goes on.
- `heal` reads relaxed JSON (single quotes, trailing commas, `True`/`None`, an object inside a string), types values by the schema, balances brackets, and gives raw text to a tool with one required string argument as that argument; what it cannot read, or text cut off before its end, is reported as `report` does. Each repair sends the client a notice.
- Under `report` and `heal`, a schema violation DeepSeek Harness finds comes back with Kilo Code's text, keeping its `INVALID_ARGS` code for malformed-call-breaker.
- In every mode, a call cut off by the output limit does not run (DeepSeek Harness), and its arguments replay as readable JSON naming its length, so the next request is not refused; the client gets `The model stopped before completing its tool calls…`. Calls and tool results without an id get one.

## How it works

`transforms.mjs` is a gateway transform on Chat Completions: it learns the offered tools from the request body (and fills missing `tool_call_id`s there), gathers a stream's `tool_calls` deltas, and at the finish emits one chunk of repaired calls before the finish. `rules.mjs` holds the name and argument repairs and the texts; `json.mjs` the relaxed JSON reader, the cut-off test, and bracket repair; `coerce.mjs` the schema typing. Arguments the gateway cannot read are wrapped under a marker key; `plugin.mjs` denies those calls at `tools/pre-execute` with the invalid-arguments text and rewrites DeepSeek Harness's `ToolArgsError` results at `tools/post-execute`.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): `studio/backend/core/inference/relaxed_json.py` (relaxed reading), `tool_healing.py` (schema coercion, bracket repair, single-string wrap), `tool_loop_controller.py` (name aliases, the execution-class set, `web_fetch` → `web_search`, cut-off arguments, `TRUNCATED_TOOL_TURN_MESSAGE`, filling tool-result ids). Kilo Code (MIT, commit 7c44bcc): `packages/opencode/src/session/llm.ts` (`experimental_repairToolCall`, lowercase repair) and `packages/opencode/src/tool/tool.ts` (the invalid-arguments text). DeepSeek Harness: the `fail-turn` behavior is its own.

## Limits

- Names are repaired in the gateway, from the request's tool list; a tool DeepSeek Harness adds after the request is built is not matched.
- `fuzzy` never guesses between two matches, never repairs into an execution-class tool, and never folds non-ASCII letters.
- Healing a relaxed object needs it to name at least one declared property, so a stray object is reported rather than run.
- Under `fail-turn`, the schema-violation text stays DeepSeek Harness's own.
- Only Chat Completions answers are repaired.
