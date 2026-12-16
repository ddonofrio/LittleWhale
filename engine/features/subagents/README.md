# subagents

## What it does

An agent launches another agent of its swarm as a subagent: a child session on that agent's preset and model, with its own prompt and tools. The swarm decides whether its agents may launch, which agents, how many at the same time, and how many in all; the harness decides how deep, what context the subagent starts with, how the answer comes back, which model it runs, which tools subagents never get, and whether a finished subagent can be continued.

## How to use it

The swarm's fields (`subagents: { enabled, agentIds, parallel, serial, stopOthers }`, see [definition/README.md](../../definition/README.md)) and these options:

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `maxDepth` | number 0..8 | levels that may launch | 1 | 1 | 1 | 0 |
| `parallelScope` (advanced) | select | `swarm`, `tree` | `swarm` | `tree` | `tree` | `tree` |
| `childContext` | select | `fresh`, `fork`, `model-chooses` | `fresh` | `model-chooses` | `fresh` | `fresh` |
| `subagentResult` | select | `foreground`, `background`, `model-chooses` | `foreground` | `background` | `model-chooses` | `foreground` |
| `childModelChoice` | select | `agent`, `caller-may-pick` | `agent` | `agent` | `caller-may-pick` | `agent` |
| `subagentModel` (advanced) | text | `<provider id>/<model id>` or empty | empty | empty | empty | empty |
| `childDeniedTools` | list | tool ids | `ask_user_question` | `ask_user_question` | `todo_write`, `ask_user_question` | none |
| `resumeChild` | toggle | | on | on | on | off |

```js
options: { subagents: { subagentResult: "model-chooses", childModelChoice: "caller-may-pick" } }
```

The model reads (rules.mjs):

- a finished launch, as Kilo Code's task tool: `<task id="coder-1" state="completed">`, `<task_result>`, the answer, `</task_result>`, `</task>`; a failed one with `<task_error>` and `This subagent session can be resumed: call the subagent tool again with task_id="coder-1" and a prompt describing how to continue or recover. Its prior context is preserved.`
- a background launch: Kilo Code's `The task is working in the background. You will be notified automatically when it finishes. …`
- a launch that names no agent goes to the one agent the caller may launch; where it may launch several, it is refused with `A launch needs the agent: one of coder, writer.`, and, where a subagent may be continued, `To continue a subagent you launched, give its name as task_id with the prompt; nothing else is needed.` A launch without `description` is labelled with the first line of its prompt, cut at a word to 60 characters (`labelOf`); the label is only shown, as list_agents's `task:`.
- refusals: `This swarm does not let agents launch subagents.`, `This swarm does not let that agent be launched as a subagent.`, `This swarm has launched its 4 subagents; it launches no more. Finish the work with the agents that exist.`, `This swarm runs 1 subagent at a time. Wait for one to finish, or stop one you launched.`, the depth text, `Coder has no model, so it cannot be launched. …`, and for an unknown model the closest names.

## How it works

[`rules.mjs`](rules.mjs): `admitLaunch` checks, in order, the swarm allows subagents, the agent is launchable (listed, not of mode `primary`), the depth, the launches in all, the subagents running at once; `childModel` resolves the picked model, the agent's first, the harness's subagent model, or none; `taskText` and `backgroundText` word the result.

[`feature.mjs`](feature.mjs) compiles the root row `littlewhale-subagents` and a patch of DeepSeek Harness's `subagent` row that lifts its own tree-wide limit (`maxActiveSubagents`) past any swarm's and sets its `maxDepth`. [`plugin.mjs`](plugin.mjs) provides the `littlewhaleSubagents` service the agents family's launch tools call: it admits a launch against the caller's swarm, reserves the instance name, counts the launch for the swarm and the subagent as running for the limit's scope (the swarm, or the root agent's tree), and starts it with `ctx.subagents.startActivation` (provider `spawn` with the agent's preset, or `fork`). In the foreground it delivers to the caller and awaits the result; in the background it delivers to the parent, which DeepSeek Harness wakes with a completion notice. A continued subagent gets its prompt through `ctx.subagents.sendMessage`, and its turn's end is the answer; the notice DeepSeek Harness also sends the caller is dropped in the foreground. A stopped caller's turn interrupts the subagents it runs, with the caller's authority. Every subagent's scope masks `childDeniedTools` (`tools.restrict`).

## What it took from which project

- DeepSeek Harness: the subagent runtime (`spawn` and `fork` providers, child headers with parent, depth, and origin, completion notices, `structured_output`), the depth text.
- Kilo Code (commit 7c44bcc, MIT): the task result wrapping and resume hint (`tool/task.ts`, `kilocode/task-resume.ts`), the background text, the agent list in the tool description (`tool/registry.ts`), the `task_id` continuation, the caller's model choice.
- LittleWhale's old runtime: the refusals and the two limits of `web/swarm-harness.mjs` `admitLaunch`, which nothing applied before.

## Limits

- A denied tool called anyway fails as an unknown tool, not DeepSeek Harness's `DELEGATED_CALLER`.
- The limit at the same time counts a subagent from launch to the end of its run; a background subagent that is idle and waiting for messages does not count.
- `scriptedWorkflows` belongs to the workflow family.
- The launches in all are counted again, on a node that continues a session, from the launches its root's log records (the agent-definition feature's `launched` records); the subagents running at once start from none. A branch (any session with an inherited prefix: one `engine.open` with `fork` makes, or a revert) counts only the launches recorded after its fork, where session-store's `ownStart` starts a branch's own events: the saved conversation's launches are not its own, so a conversation continued on many branches has the swarm's limit in all on each.
