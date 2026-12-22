# Concepts

The words the engine's documents use, each defined once, and the definition a client gives the engine, field by field. [api.md](api.md) is the interface that uses them; [definition/README.md](../definition/README.md) holds every rule a definition must follow, which this page does not repeat.

## Words

| Word | Meaning |
|---|---|
| **harness** | Everything that surrounds a model and makes it an agent that works: the loop it turns in, the tools it may call, what fills its context window, the limits and repairs around each request. Little Whale Harness is one harness with many options; a definition sets them |
| **definition** | A plain JSON value that says everything about one harness: its providers, agents, swarms, and option values, and optionally its MCP servers and services. It holds no key. The client keeps it; the engine checks it (`engine.check`) and runs it (`engine.open`) |
| **preset** | A name for a set of option values: `littlewhale`, tuned for small models, or `deepseek`, `kilo`, `unsloth`, which reproduce DeepSeek Harness, Kilo Code, and Unsloth Studio. A definition names one, and every option it leaves out takes that preset's value. A preset is not a property of the harness: once the values are filled in, nothing remembers where they came from |
| **provider** | A service that answers model requests over HTTP, such as OpenRouter or a local server: an id, a kind, the wire format it speaks (`api`), and its address. Its key is given to `engine.open` in `secrets`, by the provider's id, and never leaves the host side |
| **model** | One model of one provider that an agent may run on: the provider's id, the model's id, and settings such as its reasoning effort and sampling. An agent lists one or more; it runs on the first, and may switch to another with the `set_model` tool when its swarm allows |
| **service** | A model that does not chat, which some tools need: an embeddings, image, video, speech, or transcription model. A definition names each under `services`; a tool that needs a service the definition lacks is not offered |
| **agent** | A role a model plays: a name, a description, a prompt, its models, and its tools. The definition declares agents once; swarms place them. At run time an agent may have several running instances, each with its own session |
| **lead** | The agent the client talks to: the first agent, in swarm order, that starts on launch and has a model. `node.send` gives the lead a message, and `node.session` is the lead's session |
| **swarm** | A group of the definition's agents that work together: which of them start when the node does, whether they may launch each other as subagents and how many at once, whether they may message each other, switch models, and what each may read and write of the swarm's shared memory. A definition has 1 to 16 |
| **subagent** | An agent another agent launched with the `subagent` tool to do one task, in a session of its own below its caller's. It answers its caller, not the client. Its swarm's `subagents` field says who may be launched and how many |
| **tool** | Something a model may call: a name, a description, and parameters, such as `read` or `web_search`. A tool is named by its id in the [tool library](../../tools/README.md); [tools.md](tools.md) lists every tool the engine runs |
| **tool family** | A set of tools that share an implementation, such as `files` (`read`, `write`, `edit`, …). An agent names tools, not families; the engine mounts each family whose tools some agent has |
| **feature** | One behavior of the harness, with its options: how a turn ends, how a context is compacted, which calls need approval. Each feature is a folder under [`features/`](../features/index.mjs) with its README; [options.md](options.md) lists them all |
| **option** | One setting of a feature, with a kind (toggle, select, number, slider, text, list, rules), the values it accepts, and the value each preset gives it. An option a feature marks per agent may take another value for one agent |
| **node** | One running harness: one child process of DeepSeek Harness, opened with `engine.open` and closed with `node.close`. Its agents run inside it; a crash or a runaway tool stays inside it. An engine may hold many nodes |
| **environment** | The folder a node works in, given to `engine.open` as `environment.folder`. Its agents' tools read and write there, and the environment feature refuses writes outside it |
| **session** | An agent's conversation: an append-only log DeepSeek Harness keeps in the engine's home, one per lead and one per subagent. It outlives the node: `engine.open({ session })` continues it |
| **turn** | What an agent does with one message, from the message to the answer: one or more steps. `node.send` resolves with the answer of the turn that took the message up |
| **step** | One model request within a turn and the tool calls its answer asks for. A turn ends when a step's answer asks for no tool, or when a limit or a stop ends it |
| **interaction** | A question the runtime asks the client and waits on: an approval of a tool call, a question to the user, or a call to a tool the client runs itself. It arrives as an `interaction` event and is answered with `node.answer` |
| **client** | The program that uses the engine: LittleWhale's Web interface, a workflow that connects harnesses, a test. It holds the definitions and keys, says when it opens a node what it can answer and draw, and draws whatever the node shows |

## The definition

A definition is one object. Every field below is checked by `engine.check` (`checkDefinition`), which reports every problem at once and returns the definition completed from its preset; the [rules table](../definition/README.md#the-rules) says exactly what each field accepts and what fills it when left out.

### Version, name, preset

`version` is always `1`. `name` is what a client shows. `preset` is the preset the options start from, `littlewhale` when left out.

### Providers

`providers` lists where the models are: `{ id, kind, api, baseURL }`. `id` is the name the agents' models and the secrets use; `kind` says what the provider is (`openrouter`, `ollama`, …); `api` the wire format (`openai`, `anthropic`, `google`, `azure`, or `other`); `baseURL` its address. A provider holds no key: a definition with `apiKey` is refused.

### Agents

`agents` lists the agents: `id`, `name`, `description` (what the agent does, for the people and agents that choose it), `toolDescription` (what a caller reads when it may launch the agent as a subagent), `prompt` (its instructions), `models`, `tools`, and optionally `mcpServers` and `launches` (the agents it may launch, of those its swarm lets be launched; any of them when left out).

### Models

Each of an agent's `models` names `providerId` and `modelId`, and may carry what the provider's listing says of the model (`name`, `contextWindow`, `maxOutput`, `input`: `["text", "image"]` for a model that reads images, `price`) and how to run it (`effort`, the reasoning level; `efforts`, the levels it offers; `sampling`: `temperature`, `topP`, `topK`, `minP`, penalties, `maxTokens`). The agent runs on its first model.

### Tools

An agent's `tools` lists tool ids from the [tool library](../../tools/README.md), such as `read`, `bash`, or `subagent`; [tools.md](tools.md) lists them by family, with what each needs to be offered. A tool whose need is missing on this machine or in this definition (a program, a client capability, a service) is left out when the node opens, and the node's `notes` say which and why. The tools that act on other agents (`subagent`, `send_message`, …) are given as the agent's swarm allows.

### Swarms

`swarms` groups the agents. Each swarm lists its `agents`, each `{ agentId, startOnLaunch, memory }`: whether it starts with the node, and what it may read and write of the swarm's shared memory (`fullContext`, `compactedContext`, `episodic`, `plans`, `dialogue`). Its other fields say what its agents may do with each other: `switchModel` and `switchEffort` (change their own model or reasoning effort), `messaging` (message each other), and `subagents` (`enabled`, which `agentIds` may be launched, how many run at once, `parallel`, and in all, `serial`, `null` for no limit, and whether a launched agent may stop others, `stopOthers`).

### Options

`options` sets the features' options: `{ "<feature id>": { "<option id>": value } }`. An option left out takes the preset's value. `agentOptions` sets, for one agent, an option its feature marks per agent: `{ "<agent id>": { "<feature id>": { "<option id>": value } } }`. [options.md](options.md) lists every feature, option, kind, and preset value.

### MCP servers

`mcpServers` lists the MCP servers the node starts: `{ name, transport: "stdio", command, args, cwd }` for a local program, or `{ name, transport: "http", url }` for a remote one. An agent is given a server's tools by naming it in its own `mcpServers`; its tools are then called `mcp__<name>__<tool>`. A server's secrets (headers, environment values) are not part of the definition: they go to `engine.open` under `mcp:<name>` ([api.md](api.md#mcp-servers)).

### Services

`services` names the models that do not chat, by service id: `{ "embeddings": { providerId, modelId, …settings } }`, with `image`, `video`, `speech`, and `transcription` the other ids. The provider is one of the definition's, and its key is given like any other. `engine.services()` lists the ids, and [tools.md](tools.md) which tool needs which.

## A small example

One agent on one model, with the tools to read and change files, and every option from the `littlewhale` preset:

```json
{
  "version": 1,
  "name": "Site",
  "preset": "littlewhale",
  "providers": [
    { "id": "openrouter", "kind": "openrouter", "api": "openai", "baseURL": "https://openrouter.ai/api/v1" }
  ],
  "agents": [
    {
      "id": "coder",
      "name": "Coder",
      "description": "Builds and fixes small websites.",
      "prompt": "You build small websites. Keep pages simple and valid.",
      "models": [
        { "providerId": "openrouter", "modelId": "qwen/qwen3.5-9b", "contextWindow": 40960, "sampling": { "temperature": 0.6, "topP": 0.95, "topK": 20 } }
      ],
      "tools": ["read", "write", "edit", "glob", "grep", "bash"]
    }
  ],
  "swarms": [
    { "id": "main", "name": "Main", "agents": [{ "agentId": "coder", "startOnLaunch": true }] }
  ]
}
```

`coder` is the lead: the only agent, it starts on launch and has a model. The node is opened with this definition, a folder, and the key: `engine.open({ definition, environment: { folder }, secrets: { openrouter: "<key>" } })`.

## A larger example

A swarm of two agents: a lead that plans and searches the project's documents, and a writer it launches as a subagent, two at a time. The writer has a GitHub MCP server's tools; the definition names an embeddings model so that `knowledge_search` searches by meaning and `embed` is offered; the writer's tool results are kept shorter than the lead's (`toolResultMaxSize`, an option the tool-result-limits feature marks per agent); and the harness's step limit is raised for everyone.

```json
{
  "version": 1,
  "name": "Docs team",
  "preset": "littlewhale",
  "providers": [
    { "id": "openrouter", "kind": "openrouter", "api": "openai", "baseURL": "https://openrouter.ai/api/v1" }
  ],
  "agents": [
    {
      "id": "planner",
      "name": "Planner",
      "description": "Plans the documentation work and hands each page to a writer.",
      "prompt": "You plan documentation. Give each page to a writer, then check what comes back.",
      "models": [
        { "providerId": "openrouter", "modelId": "qwen/qwen3-14b", "effort": "low" },
        { "providerId": "openrouter", "modelId": "qwen/qwen3.5-9b" }
      ],
      "tools": ["read", "glob", "knowledge_search", "embed", "todo_write", "subagent", "list_agents", "wait_agent"]
    },
    {
      "id": "writer",
      "name": "Writer",
      "description": "Writes one documentation page.",
      "toolDescription": "Give it one page to write: its path, its subject, and the sources to read.",
      "prompt": "You write one documentation page at a time, in plain words.",
      "models": [{ "providerId": "openrouter", "modelId": "qwen/qwen3.5-9b" }],
      "tools": ["read", "write", "edit", "grep"],
      "mcpServers": ["github"]
    }
  ],
  "swarms": [
    {
      "id": "docs",
      "name": "Docs",
      "agents": [
        { "agentId": "planner", "startOnLaunch": true },
        { "agentId": "writer", "memory": { "fullContext": "none", "episodic": "read" } }
      ],
      "switchModel": true,
      "messaging": false,
      "subagents": { "enabled": true, "agentIds": ["writer"], "parallel": 2, "serial": 10 }
    }
  ],
  "mcpServers": [
    { "name": "github", "transport": "http", "url": "https://api.githubcopilot.com/mcp/" }
  ],
  "services": {
    "embeddings": { "providerId": "openrouter", "modelId": "baai/bge-base-en-v1.5", "dimensions": 768 }
  },
  "options": {
    "step-limit": { "maxSteps": 60 }
  },
  "agentOptions": {
    "writer": { "tool-result-limits": { "toolResultMaxSize": 2000 } }
  }
}
```

The GitHub server's token goes to `engine.open` beside the provider's key: `secrets: { openrouter: "<key>", "mcp:github": { headers: { Authorization: "Bearer <token>" } } }`. The planner may switch to its second model with `set_model`, since its swarm allows it.
