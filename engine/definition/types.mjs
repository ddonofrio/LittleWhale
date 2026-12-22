// The shapes of a harness definition and of the declarations it is checked against: features with their options
// and behaviors, tool families with their tools. This file holds only JSDoc type definitions; it exports nothing
// at run time.

/**
 * Where an equivalence class or a behavior is tested: on the scripted model, on a live model, or by hand.
 * @typedef {"scripted" | "live" | "manual"} TestedOn
 */

/**
 * A model provider the definition's agents use. It holds no key: secrets are given to `engine.open`.
 * @typedef {object} Provider
 * @property {string} id  unique among the providers
 * @property {string} kind  the kind of provider, such as `openrouter` or `ollama`
 * @property {"openai" | "anthropic" | "google" | "azure" | "other"} api  the protocol it speaks
 * @property {string} baseURL  an http(s) URL, or empty for the kind's own
 */

/**
 * Sampling settings sent with an agent model's requests. Every field is optional.
 * @typedef {object} Sampling
 * @property {number} [temperature]  0 to 2
 * @property {number} [topP]  0 to 1
 * @property {number} [topK]  an integer, 0 or more
 * @property {number} [minP]  0 to 1
 * @property {number} [presencePenalty]  -2 to 2
 * @property {number} [frequencyPenalty]  -2 to 2
 * @property {number} [repetitionPenalty]  more than 0
 * @property {number} [maxTokens]  an integer, 1 or more
 */

/**
 * One model of an agent. The first model answers; the others take over, in order, when it fails.
 * @typedef {object} AgentModel
 * @property {string} providerId  the id of one of the definition's providers
 * @property {string} modelId  the model's id at that provider
 * @property {string} [effort]  the reasoning effort; left out, the model keeps its own
 * @property {string[]} [efforts]  the reasoning levels the model offers (`none` or `off`, `minimal`, `low`, `medium`,
 *   `high`, `xhigh`, `max`), from what the client knows of it; left out, the runtime's catalog decides
 * @property {Sampling} [sampling]
 * @property {string} [name]  what a provider's listing calls the model, for display
 * @property {number} [contextWindow]  tokens, from a provider's listing, for models the runtime's catalog does not describe
 * @property {number} [maxOutput]  tokens the model may write in one answer, from a provider's listing
 * @property {("text" | "image")[]} input  what the model reads; `["text"]` when the definition leaves it out
 * @property {Price} [price]  what the model costs, which the cost-accounting feature prefers to the runtime's catalog
 */

/**
 * What a model costs, in US dollars per million tokens. A field left out costs nothing.
 * @typedef {object} Price
 * @property {number} [input]  uncached prompt tokens
 * @property {number} [output]  answer tokens, reasoning included
 * @property {number} [cacheRead]  prompt tokens read from the provider's cache
 * @property {number} [cacheWrite]  prompt tokens written to the provider's cache
 */

/**
 * An agent: a system prompt, the models that answer it, and the tools it may call.
 * @typedef {object} Agent
 * @property {string} id  unique among the agents
 * @property {string} name
 * @property {string} description  for people
 * @property {string} toolDescription  what other agents read when they choose which agent to launch
 * @property {AgentModel[]} models
 * @property {string} prompt  the system prompt
 * @property {string[]} tools  tool ids, each listed by some tool family
 * @property {string[]} [mcpServers]  the names of the definition's MCP servers whose tools the agent is given
 * @property {string[]} [launches]  the agents it may launch, of those its swarm lets be launched; left out, any of them
 */

/**
 * An MCP server the definition's agents may be given (definition/mcp-servers.mjs). It holds no secret: environment
 * values and headers are given to `engine.open` in `secrets`, under `mcp:<name>`.
 * @typedef {object} McpServer
 * @property {string} name  1 to 32 letters, digits, `-`, `_`; its tools are named `mcp__<name>__<tool>`
 * @property {string} title  shown before each of its tools' descriptions; the name when left out
 * @property {"stdio" | "http"} transport  a local command the engine starts, or an address over Streamable HTTP
 * @property {string} [command]  stdio: the program
 * @property {string[]} [args]  stdio: its arguments
 * @property {string} [cwd]  stdio: its working folder, relative to the environment; the environment when empty
 * @property {string} [url]  http: the server's address
 * @property {boolean} enabled  false keeps the server's entry without starting it
 */

/**
 * The access an agent of a swarm has to each of the swarm's memories.
 * @typedef {object} SwarmMemory
 * @property {"none" | "read" | "write" | "readwrite"} fullContext
 * @property {"none" | "read" | "write" | "readwrite"} compactedContext
 * @property {"none" | "read"} dialogue
 * @property {"none" | "read" | "write" | "readwrite"} episodic
 * @property {"none" | "read" | "write" | "readwrite"} plans
 */

/**
 * One agent of a swarm.
 * @typedef {object} SwarmAgent
 * @property {string} agentId  the id of one of the definition's agents
 * @property {boolean} startOnLaunch  whether it runs when the swarm starts
 * @property {SwarmMemory} memory
 */

/**
 * Whether and how the agents of a swarm launch subagents.
 * @typedef {object} SwarmSubagents
 * @property {boolean} enabled
 * @property {string[]} agentIds  the swarm's agents that can be launched
 * @property {number} parallel  subagents running at the same time
 * @property {number | null} serial  subagents the swarm launches in all; null for no limit
 * @property {boolean} stopOthers  whether an agent may stop subagents it did not launch
 */

/**
 * A swarm: agents and what they may do together.
 * @typedef {object} Swarm
 * @property {string} id  unique among the swarms
 * @property {string} name
 * @property {SwarmAgent[]} agents
 * @property {boolean} switchModel  agents may switch among their own models
 * @property {boolean} switchEffort  agents may set their own reasoning effort
 * @property {SwarmSubagents} subagents
 * @property {boolean} messaging  agents may message each other
 */

/**
 * Everything about a harness, as a plain JSON value.
 * @typedef {object} Definition
 * @property {1} version
 * @property {string} name
 * @property {"littlewhale" | "deepseek" | "kilo" | "unsloth"} preset  where options the definition leaves out take their values
 * @property {Provider[]} providers
 * @property {Agent[]} agents
 * @property {Swarm[]} swarms
 * @property {Record<string, Record<string, unknown>>} options  feature id → option id → value
 * @property {Record<string, Record<string, Record<string, unknown>>>} agentOptions  agent id → feature id → option id → value, for options declared `perAgent`
 * @property {McpServer[]} [mcpServers]  the MCP servers its agents may be given; present only when the definition gives them
 * @property {Record<string, Service>} [services]  models that are not chat models, by service id (`embeddings`, `image`,
 *   `video`, `speech`, `transcription`); present only when the definition gives them (services.mjs)
 */

/**
 * A model that is not a chat model, which tools that need its service reach through the gateway.
 * @typedef {object} Service
 * @property {string} providerId  the id of one of the definition's providers
 * @property {string} modelId  the model's id at that provider
 */

/**
 * One choice of a `select` option.
 * @typedef {object} Choice
 * @property {string} id
 * @property {string} [label]
 */

/**
 * One field of a `rules` option: declared like an option of its kind, without presets.
 * @typedef {object} RuleField
 * @property {string} id
 * @property {"toggle" | "select" | "number" | "slider" | "text" | "list"} kind
 * @property {Choice[]} [choices]
 * @property {number} [min]
 * @property {number} [max]
 * @property {boolean} [unlimited]
 * @property {number} [maxLength]
 * @property {number} [maxItems]
 * @property {string} [label]
 */

/**
 * An option of a feature.
 * @typedef {object} Option
 * @property {string} id  unique within its feature
 * @property {"toggle" | "select" | "number" | "slider" | "text" | "list" | "rules"} kind
 * @property {number} [min]  `number`, `slider`
 * @property {number} [max]  `number`, `slider`
 * @property {boolean} [unlimited]  `number`: null means no limit
 * @property {Choice[]} [choices]  `select`
 * @property {number} [maxLength]  `text`; `list`, for each item
 * @property {number} [maxItems]  `list`, `rules`
 * @property {RuleField[]} [fields]  `rules`
 * @property {boolean} [perAgent]  whether the value may differ per agent
 * @property {string} [label]
 * @property {string} [help]
 * @property {string} [group]
 * @property {{littlewhale: unknown, deepseek: unknown, kilo: unknown, unsloth: unknown}} presets  the value each preset starts with
 * @property {{deepseek?: string, kilo?: string, unsloth?: string}} [from]  what each source project calls it
 */

/**
 * Something the harness does in a situation; each is an equivalence class.
 * @typedef {object} Behavior
 * @property {string} id  unique within its feature
 * @property {string} text  the behavior as a sentence
 * @property {TestedOn} on
 */

/**
 * What a feature's or a family's `compile` returns.
 * @typedef {object} Compiled
 * @property {unknown[]} [root]  rows mounted at the root
 * @property {((agent: Agent) => unknown[]) | unknown[]} [preset]  rows mounted in an agent's preset
 * @property {unknown[]} [gateway]  gateway transforms
 * @property {Record<string, {from: string}>} [surface]  tool id → the name the plugin registers
 * @property {string[]} [notes]  sentences for the user
 */

/**
 * One harness behavior with its options: the declaration in a feature's `feature.mjs`.
 * @typedef {object} Feature
 * @property {string} id
 * @property {string} title
 * @property {string} [summary]
 * @property {Option[]} options
 * @property {Behavior[]} [behaviors]
 * @property {(input: object) => Compiled} compile
 * @property {(input: { definition: Definition, optionsFor: (agent: Agent) => Record<string, unknown>, families: ToolFamily[], agent: Agent }) => Record<string, import("./arguments.mjs").Declaration>} [declareTools]
 *   what each tool the feature registers for an agent declares about its arguments, by name, as a family's tool
 *   declares it; compile gives every feature these declarations beside the families' (compile/index.mjs)
 */

/**
 * One equivalence class of a tool, as its family declares it.
 * @typedef {object} ToolClass
 * @property {string} id  `valid`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live`, or a parameter group
 * @property {TestedOn} on
 */

/**
 * One tool of a family.
 * @typedef {object} Tool
 * @property {string} id  the tool's id in the tool library
 * @property {{binary?: string | string[], provider?: string, client?: string, shows?: string, platform?: string, service?: string}} [needs]  `binary`: a program on the PATH, or a list of which any one will do;
 *   `client`: `questions` or `approvals`, what the client answers; `shows`: a kind the client draws (`client.shows`), such as `chart`;
 *   `service`: a service the definition must name (services.mjs), such as `embeddings`
 * @property {string} [when]  what else compile requires to offer the tool, besides `needs`, completing the sentence
 *   "Offered to an agent whose tools list it, when …": an option, the agent's swarm, or the client, as its notes say
 * @property {ToolClass[]} classes
 * @property {(string | {arg: string, as?: "path" | "glob" | "patch"})[]} [paths]  the arguments that name files or folders:
 *   a place such as `"file_path"` or `"files[].path"`, or `{ arg, as }` for a glob pattern or a patch (arguments.mjs)
 * @property {string[]} [urls]  the arguments that name addresses, such as `["url"]`
 * @property {string[]} [commands]  the arguments that hold a command a shell runs, such as `["command"]`
 * @property {boolean} [readOnly]  true when the tool changes nothing: no file, no process, nothing outside the agent
 * @property {string[]} [writes]  of a `readOnly` tool, the arguments that name a file it writes when a call gives them
 */

/**
 * A set of tools that share an implementation: the declaration in a family's `family.mjs`.
 * @typedef {object} ToolFamily
 * @property {string} id
 * @property {string} title
 * @property {Tool[]} tools
 * @property {(input: object) => Compiled} compile
 */

/**
 * One thing wrong with a definition or a declaration.
 * @typedef {object} Problem
 * @property {string} path  where it is, such as `agents[1].models[0].providerId`; empty for the value itself
 * @property {string} message  a sentence a person can act on
 */

export {};
