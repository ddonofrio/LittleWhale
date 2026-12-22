# subagents

## What it does

An agent launches another agent of its swarm as a subagent: a child session on that agent's preset and model, with its own prompt and tools. The swarm decides whether its agents may launch, which agents, how many at the same time, and how many in all (`serial`, `null` for no limit); the harness decides how deep, what context the subagent starts with, how the answer comes back, which model it runs, which tools subagents never get, and whether a finished subagent can be continued.

## How to use it

The swarm's fields (`subagents: { enabled, agentIds, parallel, serial, stopOthers }`), an agent's own `launches` (both in [definition/README.md](../../definition/README.md)), and the options below.

`launches` says which agents that agent may launch, of the swarm's `agentIds`; left out, any of them. The launch tool lists only those, and a launch of another is refused. An agent left with none is not offered `subagent`. `subagent_fork` makes a copy of the caller, so `launches` does not limit it.

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `maxDepth` | number 0..8 | levels that may launch | 1 | 1 | 1 | 0 |
| `parallelScope` (advanced) | select | `swarm`, `tree`, `caller` | `swarm` | `tree` | `tree` | `tree` |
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

- a finished launch, as Kilo Code's task tool: `<task id="coder-1" state="completed">`, `<task_result>`, the answer, `</task_result>`, `</task>`; a failed one with `<task_error>` and, where `resumeChild` lets it be continued, `This subagent session can be resumed: call the subagent tool again with task_id="coder-1" and a prompt describing how to continue or recover. Its prior context is preserved.`
- a background launch: Kilo Code's `The task is working in the background. You will be notified automatically when it finishes. …`; one that waits for a free place: `<task id="coder-2" state="waiting">` and `Your swarm runs 1 subagent at a time, so the task waits for a free place and starts by itself when one finishes. You will be notified automatically when it finishes.` (`You run 1 subagent at a time, …` under `parallelScope: "caller"`), then Kilo Code's same advice. If it then cannot start, its caller is told `coder-2 could not start after waiting for a place: …`; a continuation of it before it starts is refused with `coder-2 has not started yet: it waits for a free place and starts by itself. Its answer will come to you as a message.`, and `send_message` or `wait_agent` naming it with the first sentence alone; an agent that stops it before it starts ends it with `lead stopped coder-2 before it started; nothing of it ran.`
- the launch tool's declaration marks `agent` required (the agents family's [plugin.mjs](../../tools/agents/plugin.mjs)), but the schema does not refuse a launch that names no agent, or a blank one: it goes to the one agent the caller may launch; where it may launch several, it is refused with `A launch needs the agent: one of coder, writer.`, and, where a subagent may be continued, `To continue a subagent you launched, give its name as task_id with the prompt; nothing else is needed.` A launch without `description` is labelled with the first line of its prompt, cut at a word to 60 characters (`labelOf`); the label is only shown, as list_agents's `task:`.
- refusals: `This swarm does not let agents launch subagents.`, `You cannot launch mini-builder. You can launch: mini-scout.`, `This swarm has launched its 4 subagents; it launches no more. Finish the work with the agents that exist.`, `This swarm runs 1 subagent at a time, and its one place is held by you or by an agent that is itself waiting, so this subagent could not start now. Launch it again once a subagent you wait for has answered, or stop one you launched.`, the depth text, `Coder has no model, so it cannot be launched. …`, and for an unknown model the closest names.

Under `swarm` and `tree` a subagent that waits for one of its own still holds its place, so with `parallel: 1` its launch is refused (`WAITS_ON_ITSELF`). For deeper launches one at a time, use `parallelScope: "caller"` with `maxDepth` above 1: each agent runs `parallel` subagents of its own. In the foreground, with `parallel: 1`, that is one line of agents, each waiting for the next, and no wait can block itself, since the places an agent waits for are held only by its own subagents.

## How it works

[`rules.mjs`](rules.mjs): `admitLaunch` checks, in order, the swarm allows subagents, the caller may launch the agent (`launchableOf`: in the swarm's list, in the caller's `launches` when it has them, not of mode `primary`), the depth, the launches in all, then, with `placeFor`, whether the launch starts now or waits its turn: it waits when the subagents running at once reach the limit or other launches already wait. It is refused (`WAITS_ON_ITSELF`) only when `waitIsStuck`: every subagent holding a place is the caller of a launch that waits for its answer, or an ancestor of one, so no place would ever be freed; `childModel` resolves the picked model, the agent's first, the harness's subagent model, or none; `taskText` and `backgroundText` word the result.

[`feature.mjs`](feature.mjs) compiles the root row `littlewhale-subagents` and a patch of DeepSeek Harness's `subagent` row that lifts its own tree-wide limit (`maxActiveSubagents`) to the largest it takes and sets its `maxDepth`. [`plugin.mjs`](plugin.mjs) provides the `littlewhaleSubagents` service the agents family's launch tools call: it admits a launch against the caller's swarm, reserves the instance name, counts the launch for the swarm and the subagent as running for the limit's scope (the swarm, the root agent's tree, or the agent that launched it), and starts it with `ctx.subagents.startActivation` (provider `spawn` with the agent's preset, or `fork`). In the foreground it delivers to the caller and awaits the result; in the background it delivers to the parent, which DeepSeek Harness wakes with a completion notice. A launch or a continuation that must wait joins the queue of its limit's key, in order; it holds its reserved name and counts toward the launches in all at once (a launch cancelled before it starts gives both back). When a subagent finishes, the first waiting ones take the free places, before anything else can, and start: a launch registers its instance and starts its activation then, so the answer of a foreground launch comes back in its tool result as if it had started at once. The waiting launch of a foreground call is cancelled when that call's signal aborts (its caller's turn stopped); a background launch, whose call returned, waits on a signal of its own and is cancelled when its caller's turn is stopped, when its caller ends, or by `interrupt_agent` (`stopWaiting`); every wait is cancelled when the node closes. Each wait is told to the client as the feature event `subagent-waiting` (`change`: `waiting`, `started`, `cancelled`). A continued subagent gets its prompt through `ctx.subagents.sendMessage`, and its turn's end is the answer; the notice DeepSeek Harness also sends the caller is dropped in the foreground. A stopped caller's turn interrupts the subagents it runs, with the caller's authority. Every subagent's scope masks `childDeniedTools` (`tools.restrict`).

## What it took from which project

- DeepSeek Harness: the subagent runtime (`spawn` and `fork` providers, child headers with parent, depth, and origin, completion notices, `structured_output`), the depth text.
- Kilo Code (commit 7c44bcc, MIT): the task result wrapping and resume hint (`tool/task.ts`, `kilocode/task-resume.ts`), the background text, the agent list in the tool description (`tool/registry.ts`), the `task_id` continuation, the caller's model choice.
- LittleWhale's old runtime: the refusals and the two limits of `web/swarm-harness.mjs` `admitLaunch`, which nothing applied before.

## Limits

- A denied tool called anyway fails as an unknown tool, not DeepSeek Harness's `DELEGATED_CALLER`.
- The limit at the same time counts a subagent from launch to the end of its run; a background subagent that is idle and waiting for messages does not count. A continuation counts as a launch does, from the moment it is given its prompt.
- Neither a wait nor a subagent's work has a time limit: a foreground launch or continuation says to the [tool-call-timeout](../tool-call-timeout/README.md) feature that its call lasts as long as another agent's work (`delegates`), and is never timed out. A subagent ends by itself, by the harness's other limits when it has them (steps, tool calls), or when it or its caller is stopped; a wait that could never end is refused, as above.
- `waitIsStuck` takes every ancestor of a waiting caller as waiting, even one that launched it in the background and might finish; such a launch can be refused although its wait would have ended.
- A launch waiting for a place has no session yet: the run's tree, which draws sessions, shows it only through its caller's running `subagent` call and the `subagent-waiting` event.
- `scriptedWorkflows` belongs to the workflow family.
- The launches in all are counted again, on a node that continues a session, from the launches its root's log records (the agent-definition feature's `launched` records); the subagents running at once start from none. A branch (any session with an inherited prefix: one `engine.open` with `fork` makes, or a revert) counts only the launches recorded after its fork, where session-store's `ownStart` starts a branch's own events: the saved conversation's launches are not its own, so a conversation continued on many branches has the swarm's limit in all on each.
