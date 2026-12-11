# tool-result-limits

## What it does

Decides how much of one tool result an agent's model reads. A result over the agent's limits is cut, its whole text is saved to a file inside the environment, and a notice tells the model how much was left out, where the file is, and how to read the rest with the tools that agent has. A result under every limit reaches the model exactly as the tool rendered it.

## How to use it

Every option may differ per agent (`agentOptions`).

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `toolResultMaxSize` | number 1 to 100,000,000, or no limit | 4000 | 12500 | 51200 | 16000 |
| `toolResultSizeUnit` | select `tokens` \| `chars` \| `bytes` | `tokens` | `tokens` | `bytes` | `chars` |
| `toolResultMaxLines` (advanced) | number 1 to 1,000,000, or no limit | no limit | no limit | 2000 | no limit |
| `toolResultMaxWindowPercent` (advanced) | slider 1 to 100 | 25 | 100 | 100 | 35 |
| `fitResultToRoom` | toggle | on | off | off | on |
| `truncationKeeps` (advanced) | select `head` \| `tail` \| `headAndTail` \| `toolDefault` | `headAndTail` | `headAndTail` | `toolDefault` | `head` |
| `continuationHint` (advanced) | select `readTool` \| `delegate` \| `exactCommand` | `exactCommand` | `readTool` | `delegate` | `exactCommand` |

```js
options: { "tool-result-limits": { toolResultMaxSize: 4000, toolResultSizeUnit: "tokens", truncationKeeps: "headAndTail" } },
agentOptions: { reviewer: { "tool-result-limits": { toolResultMaxSize: 16000, toolResultSizeUnit: "chars" } } },
```

**The limits.** A result is bounded by the smallest of: the size (the whole text the model reads, notice included; tokens are counted at four characters each), the share of the model's context window (window × 4 × percent characters, never below 2,000, when the definition gives the window), the room left in the window under `fitResultToRoom`, and a hard cap of 256,000 characters that applies in every preset. The line limit counts the kept lines, not the notice's. `read` bounds itself (2,000 lines, 50 KiB), so only the hard cap and the room apply to it.

**The room** is the model's window less the request that asked for the call and the answer that made it (the last `assistant/message` usage), halved because it is an estimate. With no room for any of the result, the model reads a one-line stub, `(output omitted: 41890 chars, no context room left, full output saved to .littlewhale/tool-output/lead/call_1_0.txt)`, with a shell's status line kept before it, followed by tool-result-notes' no-room note: `[No room in the window for this result, so make_text returned nothing usable. Re-reading will not help. …]`. A result shorter than the stub is left as it is.

**The part kept.** `head` keeps the start, cut on a line break when one lies in the kept half; `tail` the end; `headAndTail` half of each, with `[...]` between; `toolDefault` the end of a `bash` or `pwsh` result and the start of any other. A shell's status lines (`[exit code: 2]`, `[timed out after …]`) are always kept, so a failure never reads as a success.

**The notice** follows the cut, where `nudges.noticePlacement` puts notices: in the tool result, or as a user message of its own. Its words are those of the project the `continuationHint` comes from ([`rules.mjs`](rules.mjs), `noticeOf`):

- `readTool`, DeepSeek Harness: `(Omitted 104862 bytes. Full formatted result stored at: .littlewhale/tool-output/lead/call_1_0.txt. Use read with offset/limit, or grep this path to search within it.)`
- `delegate`, Kilo Code: `...500 lines truncated...` (or bytes, by what decided the cut), then `The tool call succeeded but the output was truncated. Full output saved to: <path>` and, for an agent with `subagent`, `Use the subagent tool to have an agent process this file with grep and read (with offset/limit). Do NOT read the full file yourself - delegate to save context.`; for another, `Use grep to search the full content or read with offset/limit to view specific sections.`
- `exactCommand`, Unsloth Studio: `... (truncated to 1979 chars for the model; showing lines 1-49 of 300, 11999 chars total. Full output saved to <path> -- continue with:` and on the next line the exact call that shows the next page, `read {"file_path":"<path>","offset":50,"limit":49})`.

The next part is named for the tools the agent has: a `read` call (at most 2,000 lines); with a shell and no `read`, `sed -n '50,98p' <path>`, or `tail -c +N <path> | head -c M` after a cut inside one long line. An agent with neither is told it has no tool that reads the file. When the file cannot be written, the notice says the full output is not retained.

### For other features: fitting a result to the room

The plugin provides the `littlewhaleToolResultLimits` service, for the context features that know the room better than this estimate:

| Member | Use |
|---|---|
| `fit({ agent, tool, callId, text, room })` | Cut `text` under the agent's limits and to `room` (`{ tokens, measured }`, halved when not measured), saving the whole of it as above. Returns `{ text, cut, starved }`, the notice appended to `text`; the text unchanged when it fits |
| `roomSource(source)` | `source(exec)` returns `{ tokens, measured }` or null for a call's result, in place of this plugin's estimate; returns a function that removes it |

## How it works

[`plugin.mjs`](plugin.mjs) is mounted at the root; [`feature.mjs`](feature.mjs) gives it, by preset, each agent's limits and whether it has `read`, `bash`, and `subagent`, and every agent's models with their windows.

| Hook | What it does |
|---|---|
| `tools/post-execute`, prepended | After the inner listeners: copies the files bash saved its long streams to into the environment and renames them in the result; cuts the tool's own text with [`limitResult`](rules.mjs), saves the whole of it ([`spill.mjs`](spill.mjs)), and adds the notice with [`withNotice`](../nudges/notices.mjs). What inner listeners appended to the result stays after the cut. Calls made by a program, refusals, harness notices, and results with an image are left alone |
| `session/event`, `llm/stream` | Keep each session's last answer usage and model, for the room and the window |

The cut is made in `tools/post-execute`, the one place a successful result's text can change: the old runtime's `cutOutput` changed it in `tools/execute`, where the tool pipeline renders the result again from its value and drops the change.

**The files.** A cut result is saved, whole or its first 8 MiB, to `.littlewhale/tool-output/<agent id>/<call id>.txt` in the environment, never replacing a file (a second one of the same name gets `-2`, `-3`, …). A stream bash saved goes to `<call id>-stream-<n>.txt` beside it. The paths in notices are relative to the environment, every tool's working directory, so the agent's file tools read them under the environment feature's rule. The engine never removes these files: they last as long as the environment's folder, and go when the client removes it.

**How it meets the tools' own caps.** DeepSeek Harness's tools keep bounding themselves first: `bash` keeps the last 64,000 bytes of a stream and saves the stream to a file in the system's temporary folder, `read` returns at most 2,000 lines and 50 KiB, `glob` 100 paths, `grep` 250 matches, `web_fetch` 200,000 characters. This feature then works on what the tool rendered: it moves bash's file into the environment, where the agent may read it, and cuts any result still over the agent's limits; the notice then names this feature's file, which holds the tool's whole rendered result, bash's own notice with the moved path included. DeepSeek Harness's `spill-policy` row stays off (compile/baseline.mjs); this feature replaces it.

**Followed by a small model.** [`e2e/live.e2e.mjs`](e2e/live.e2e.mjs) has a live small model, with `bash` and `read`, find a code word printed past the cut of a command's output, made up anew on each run, under each `continuationHint`: it can only find it by following the notice to the saved file.

## What it took from which project

- Unsloth Studio (AGPL-3.0, commit `2453070`), `studio/backend/core/inference/tools.py`, ported into [`rules.mjs`](rules.mjs): `_truncate` (the notice and the `sed -n` and `tail -c | head -c` resume commands), `_head_whole_lines`, `_zero_room_stub`, `_spill_phrase`, `_capitalise`, the window share of `_result_char_budget` with `_PAGE_CONTEXT_SHARE` and `_MIN_PAGE_CHARS`, `_UNMEASURED_ROOM_MARGIN`, `MAX_TOOL_TEXT_CHARS`, `_SPILL_MAX_BYTES`, and keeping the exit status in the stub. The no-room note is tool-result-notes' port of `starved_result_message`.
- Kilo Code (MIT, commit `7c44bcc`), `packages/opencode/src/tool/truncate.ts`: the line and byte cut, the head or tail direction, the `...N lines truncated...` notice and its two hints.
- DeepSeek Harness (MIT): the `[...]` gap and the notice of `packages/spill/spill-policy` (`src/index.ts`, `src/notice.ts`), the retrieval hint of `packages/spill/spill-local`, `read`'s exemption, and the four characters a token of `packages/llm/token-meter`.

## Limits

- Kilo Code's hints name its `Task` tool, `explore` agent, `Grep`, and `Read`; here they name `subagent`, an agent, `grep`, and `read`. Unsloth's notice says that files the code wrote persist in the working directory; that clause is left out, since most results here come from no code.
- Whether an agent can delegate is read from its tool list; a swarm that withholds `subagent` from it still gets the delegate hint.
- The room is estimated from the last answer's usage until a context feature gives it through `roomSource`; every result of one step is measured against the same room.
- Tokens are estimated at four characters each, not counted with the model's tokenizer.
- A result with an image is not cut; the media feature owns those.
- Saved files are not yet kept out of a run's list of changed files: that list belongs to the file-history feature, which is to skip `.littlewhale/`.
