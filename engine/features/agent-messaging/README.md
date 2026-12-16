# agent-messaging

## What it does

The agents of a node reach each other by instance name (`lead`, `coder-1`, `critic-1`): they send messages, list every instance, wait for an agent's next answer, and stop a subagent's turn when their swarm lets them. A message to a working agent is read at its next step; an idle agent starts a turn with it. The user reaches any agent through the engine's API (`node.steer`, `node.stop`), and a parent can be told when the user messages its subagent.

## How to use it

The swarm's fields decide whether its agents may message each other (`messaging`) and stop subagents they did not launch (`subagents.stopOthers`). One option:

| Option | Kind | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|
| `notifyParentOfUserSteer` | toggle | on | off | on | off |

```js
options: { "agent-messaging": { notifyParentOfUserSteer: false } }
```

The texts the model reads (rules.mjs): `Agent lead sent a message: ` before a message, as DeepSeek Harness words it; `No agent is named ghost. Call list_agents for the names of the agents you can reach.`; `Delivered to coder-1; it reads the message at its next step.`; `This swarm does not let you stop coder-2: you may stop only the subagents you launched.`; `critic-1 started with its swarm; no agent may stop it.`; `Stopped coder-2 before it started; nothing of it ran.` for a subagent that waited for a free place; and, to a parent, `coder-1: The user steered this subagent directly:` followed by the message.

## How it works

[`rules.mjs`](rules.mjs) holds `canStop` (never itself or a root agent; always its own subagents; others' with `stopOthers`) and the texts. [`plugin.mjs`](plugin.mjs) provides the `littlewhaleMessaging` service over the agent-definition feature's registry: a message within one subagent tree goes through `ctx.subagents.sendMessage` (which also continues a subagent no longer loaded); to another tree, such as a root agent of another swarm, it steers the live agent. `wait` resolves on the target's turn end, on a message to the caller, or on the timeout (10 s to 1 h, 30 s by default). `interrupt` cancels the target's turn with the caller's authority when it is an ancestor, and as the user otherwise, keeping its inbox. A launch that waits for a free place (the [subagents](../subagents/README.md) feature's `waiting()`) is listed with the status `waiting for a free place`, after the instances when it has none yet, and `interrupt` stops it before it starts, by the same `canStop`, through the subagents feature's `stopWaiting`; `send_message` or `wait_agent` naming it is answered `coder-2 has not started yet: it waits for a free place and starts by itself.` (`NOT_STARTED`) until it starts. A user's message (source `littlewhale-user`) inserted in a subagent's inbox is injected into its parent as a notice.

## What it took from which project

- DeepSeek Harness: delivery at the next step and waking an idle agent, the message header, wait_agent's bounds.
- Kilo Code (commit 7c44bcc, MIT): the notice to a parent when the user steers its subagent (`kilocode/steering.ts`).
- LittleWhale's old runtime: who may stop whom (`web/swarm-harness.mjs` `canStop`).

## Limits

- Messages reach instances of the same node only.
- A message to a root agent that has finished, in another tree, is refused: only DeepSeek Harness's subagent trees can continue an agent that is no longer loaded.
