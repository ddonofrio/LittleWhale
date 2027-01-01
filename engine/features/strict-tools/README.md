# strict-tools

## What it does

Declares the tools of a request `strict` to the provider, whether an agent makes it or a part of the engine makes it beside the agent, such as a [planner](../smart-planner/README.md). A server that holds a model's calls to its strict tools, such as [LWIE](https://github.com/ddonofrio/lwie), then lets the model write only the name and the parameters of a tool it is offered: a call of a tool that does not exist, such as the code of a subagent written where the tool's name goes, cannot be written. By default a provider that refuses strict tools is sent the same request without them, and that model's tools are not declared strict again in the run.

It does not check a call itself: that is the server's work, and what a server that ignores `strict` lets through is left to [tool-call-repair](../tool-call-repair/README.md).

## How to use it

| Option | Values | LittleWhale |
|---|---|---|
| `strictTools` | `adaptive`, `on`, `off` | `adaptive` |

`adaptive` in every preset. Under `adaptive` and `on`, each request in OpenAI's Chat Completions format that offers tools carries `"strict": true` in the `function` of each tool LittleWhale describes:

```json
{ "type": "function", "function": { "name": "subagent", "description": "…", "parameters": { … }, "strict": true } }
```

That holds for the requests of an agent's loop and for those made on the side ([`side-request.mjs`](../../runtime/side-request.mjs)): a planner's review, an agent's decision on its subagent's call, and a summary in DeepSeek Harness's style, which offers the agent's own tools. A request that offers none, such as a title, is sent as it is.

A tool of an MCP server (`mcp__<server>__<tool>`) is sent as it is. Its schema is written by that server, and a schema a strict server cannot hold has the whole request refused: LWIE, for one, refuses `propertyNames` in a strict tool.

The format has no field by which a server says whether it takes strict tools, so under `adaptive` the feature learns it from the answer:

- a server that takes them, or ignores the field, answers as always;
- the first request with strict tools that a route and model refuses with HTTP 400 is sent again at once without `strict`. When that request is answered, the model takes no strict tools for the node's life, the session log gets a `plugin:littlewhale/strict-tools` record (`kind: "refused"`, with the `provider` and the `model`), and the user reads `The provider refused the tools declared strict and answered without it, so this model's tools are no longer declared strict in this run.`;
- when the request without `strict` is refused with a 400 too, `strict` was not the reason: the failure goes on to the features that handle a failed request, and the model's next request is strict again. So it is when a request made on the side ends with no answer to the one without `strict`.

What is learned of a model holds for every request to it, whoever makes it.

OpenAI's own strict mode asks that every property be listed in `required` and that `additionalProperties` be false, which a tool with an optional parameter does not meet. A server that applies those rules refuses the first request of each model, and under `adaptive` the run goes on without strict tools.

Under `on` nothing is sent again without `strict`: a refusal is a failure like any other, for a server that is known to take strict tools and must never run without them. Under `off` no tool is declared strict.

## How it works

[`rule.mjs`](rule.mjs) says which tools are declared strict, and what a refused or an answered request teaches about a model. [`plugin.mjs`](plugin.mjs), at the root, sets the request field `strictTools` before each request (`llm/stream`) that offers a tool LittleWhale describes, unless the model is known to refuse. Under `adaptive` it listens on `agent/request-error`, and on `littlewhale/side-request-error` for requests made on the side, before model-request-retry, and asks for the request again, once per step and once per side request; and it reads the try's answer from the session's `assistant/message`, or from the side request's `littlewhale/side-request-end`. A side request runs under its agent's session, so the plugin keeps what it sent apart from what the loop sent. [`transforms.mjs`](transforms.mjs) writes `strict: true` at the gateway, only on a request that carries the field. A function that already says whether it is strict keeps what it says.

What a model is known to take is kept by route and model id, in the plugin's closure, in one map for the loops' requests and those made on the side.

## What it took from which project

Nothing: it is LittleWhale's own, and no code or text of another project is in it.

## Limits

- Only OpenAI's Chat Completions format. Requests in OpenAI's Responses, Anthropic's, and Google's formats are left as they are.
- A tool a client runs, and `structured_output`, whose parameters are the schema its caller asks for, are declared strict like the library's tools. One whose schema a strict server cannot hold has the request refused, and under `adaptive` the model then runs without strict tools, all of them.
- What a provider refused is kept for the node's life, not across nodes: each run finds it out again with one refused request per model.
- The `agent` parameter of `subagent` is free text, so a strict server holds the tool's name and not the agent's code.
