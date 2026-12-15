# client-tools

## What it does

Offers the model tools the client runs itself, such as one that reads the user's location in a browser. The client declares them when it opens the node; the engine offers them to the agents they name beside its own tools, and hands each call to the client as an `interaction` of kind `tool`. Either the agent waits for the client's answer, which becomes the tool's result, or the call ends the turn and the answer reaches the agent with the next message.

## How to use it

```js
const node = await engine.open({
  definition, environment,
  client: { tools: [{ name: "get_location", description: "Get the user's location.", parameters: { type: "object", properties: {} } }] },
});
node.on("interaction", (request) => {
  if (request.kind === "tool") node.answer(request.id, { text: "Paris" });
});
```

The tools, the interaction, and its answer are described in [api.md](../../docs/api.md#client-tools).

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `clientToolMode` | select | `off`: no client tool is offered; `end-turn`: a call ends the turn and its answer comes with the next message; `round-trip`: the call waits for the answer | round-trip | off | off | end-turn |
| `clientToolTimeoutSeconds` | number 30–3600 | Under round-trip, how long a call waits | 600 | 600 | 600 | 600 |

Under round-trip, an answer may also say that the agent's use of tools is over for this turn: `{ text, finalAnswer: true }`. The call's result is the text as usual, every other call of the same step still runs and is answered, and the agent's next request is the final pass of the [step-limit](../step-limit/README.md) feature: the tools stay listed with `tool_choice: "none"`, a reply that still calls one is not run, and one more request follows without tools. A client uses it when its answer tells the model to end its turn and the model must not go on whether or not it obeys. Without the step-limit feature mounted, the mark changes nothing; without the mark, nothing changes. Under end-turn the call has already ended the turn, so the mark has nothing to do. A `finalAnswer` that is not `true` or `false` is refused with `INVALID_REQUEST`.

Behaviors: `offered`, `end-turn-reports`, `end-turn-result-next`, `round-trip-result`, `final-answer`, `second-answer-refused`, `timeout`, `collision`.

What the model reads ([`rules.mjs`](rules.mjs)): the client's text as the result, or `Error: ` and it when the answer says `error: true`; under end-turn, `The client runs get_location itself; its result will come with the next message. End your turn now.`, then with the next message `The client ran get_location (call call_1_0) and returned:` and the text; past the time-out, `The client did not answer the call to get_location within 600 seconds, so it did not run. Continue without its result, or call it again if it is needed.`

A tool is not offered, with a note to the client, when its name is not 1 to 64 letters, digits, `-`, `_`; when an engine tool has it (any tool of the engine's families, `run_code`, an `mcp__` name): `The client tool read is not offered: the engine has a tool of that name, which wins.`; when the client declared it twice; when its parameters are not a JSON schema of type `object`; when it names an agent the definition does not have; and every tool under `off`.

## How it works

- [`feature.mjs`](feature.mjs) reads the client's `tools` (compile's `client`), plans which agent gets which ([`clientToolPlan`](rules.mjs)), mounts [`plugin.mjs`](plugin.mjs) in those agents' presets, and adds the tools to their surfaces.
- The plugin registers each tool with the client's description and parameters. A call asks the host over the bridge (`client-tool`, with the call's id as its key and the time-out); the host opens the interaction, times it, and answers with the client's text ([host/node.mjs](../../host/node.mjs) `askClientTool`). A stopped call withdraws it (`client-tool-close`).
- An answer marked `finalAnswer` makes the plugin call `force(agent)` on the step-limit feature's `littlewhaleFinalPass` service, looked up when needed, for the agent that made the call and no other; the final pass starts at that agent's next step, so the step's other calls run as usual.
- Under end-turn the plugin concludes the turn after the call's result and keeps waiting for the answer; on the agent's next step (`agent/pre-step`) it adds the answer as a user message. Answers are kept per session in the runtime's memory.
- A tool the runtime refuses to register (parameters it cannot take) is named in a notice at the node's first model request.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): passing a client's tools to the model, a call that ends the turn (its generic client tools), the engine's tool winning a name both use, and a call that waits for the client's result for 600 seconds (its browser tools). DeepSeek Harness and Kilo Code have no client tools; their presets turn the feature off.

## Limits

- Under end-turn, the call's own result in the session log is the sentence that the client runs it; the client's answer is a separate message of the next turn, paired by the call's id, not a tool result.
- An end-turn answer that comes while the agent is idle waits for the next message; it does not wake the agent.
- The parameters are passed to the runtime as given; the runtime does not check a call's arguments against them.
