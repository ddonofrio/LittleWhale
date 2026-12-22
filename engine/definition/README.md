# Definition

## What it does

A definition is a plain JSON value that says everything about a harness: its providers, agents, swarms, and option values. This module checks a definition against the registered features and tool families, reports every problem at once, and returns the definition completed from its preset. It also declares the option kinds a feature uses, checks a feature's or a tool family's declaration, and gives each preset's values.

| File | Holds |
|---|---|
| [`types.mjs`](types.mjs) | The JSDoc shapes: `Definition`, `Provider`, `Agent`, `AgentModel`, `Swarm`, `Feature`, `Option`, `Behavior`, `ToolFamily`, `Tool`, `Problem`, `McpServer` |
| [`options.mjs`](options.mjs) | The option kinds, `validValue`, `allowedText`, `problemsOfFeature`, `problemsOfFamily` |
| [`presets.mjs`](presets.mjs) | `PRESETS` (each with its id, label, and a one-line summary), `DEFAULT_PRESET`, `presetValues`, `matchPreset` |
| [`arguments.mjs`](arguments.mjs) | What a tool's arguments name, from its declaration (`paths`, `urls`, `commands`, `readOnly`): `pathsOfCall`, `urlsOfCall`, `commandsOfCall`, `toolDeclarations`, `globRoot`, `patchPaths`, and `problemsOfArguments`, which `problemsOfFamily` reports; a tool declared as another (`{ as: { tool, arguments } }`, a feature's alias): `mapArguments`, which fills a tool's arguments from templates, and `callAsDeclared`, the call a rule judges |
| [`check.mjs`](check.mjs) | `checkDefinition`, `leadOf`, and the limits and memory types a swarm keeps |
| [`mcp-servers.mjs`](mcp-servers.mjs) | `checkMcpServers` and `checkAgentMcpServers`: the MCP servers of a definition and the servers each agent is given |
| [`services.mjs`](services.mjs) | `SERVICE_IDS`, `checkServices`, and `serviceProviderIds`: the definition's models that are not chat models |

## How to use it

```js
import { checkDefinition, leadOf } from "./definition/check.mjs";
import { features } from "./features/index.mjs";
import { families } from "./tools/index.mjs";

const { ok, problems, definition } = checkDefinition(value, { features, families });
if (!ok) for (const { path, message } of problems) console.error(`${path}: ${message}`);
else console.log(`The lead is ${leadOf(definition).name}.`);
```

`checkDefinition` never throws on bad input. Each problem is `{ path, message }`: `path` says where, such as `agents[1].models[0].providerId` or `options["turn-limits"].maxSteps`, and `message` is a sentence that says what to do. `definition` is the completed definition when there is no problem, and `null` otherwise. Without `features` and `families`, a definition is checked against none, so every tool is unknown.

### An example

```js
{
  version: 1,
  name: "Review",
  preset: "littlewhale",
  providers: [
    { id: "openrouter", kind: "openrouter", api: "openai", baseURL: "https://openrouter.ai/api/v1" },
  ],
  agents: [
    {
      id: "reviewer",
      name: "Reviewer",
      description: "Reviews a change and says what to fix.",
      toolDescription: "",
      models: [
        {
          providerId: "openrouter",
          modelId: "qwen/qwen3-8b",
          name: "Qwen3 8B",
          contextWindow: 40960,
          maxOutput: 8192,
          input: ["text"],
          effort: "low",
          sampling: { temperature: 0.6, topP: 0.95, topK: 20, minP: 0 },
        },
      ],
      prompt: "You review changes.",
      tools: ["read", "grep"],
    },
    {
      id: "fixer",
      name: "Fixer",
      description: "Fixes what the reviewer found.",
      toolDescription: "Give it one finding to fix.",
      models: [{ providerId: "openrouter", modelId: "qwen/qwen3-8b" }],
      prompt: "You fix one finding at a time.",
      tools: ["read", "edit"],
    },
  ],
  swarms: [
    {
      id: "review",
      name: "Review",
      agents: [
        { agentId: "reviewer", startOnLaunch: true },
        { agentId: "fixer", memory: { fullContext: "none", episodic: "read" } },
      ],
      switchModel: true,
      switchEffort: true,
      subagents: { enabled: true, agentIds: ["fixer"], parallel: 2, serial: 8, stopOthers: false },
      messaging: true,
    },
  ],
  options: { "turn-limits": { maxSteps: 40 } },
  agentOptions: { fixer: { "turn-limits": { maxSteps: 10 } } },
}
```

The tools and options above are only accepted once a family lists `read`, `grep`, and `edit`, and a feature `turn-limits` declares `maxSteps` with `perAgent: true`.

### The rules

| Field | Rule | Completed with |
|---|---|---|
| the definition | An object. A field other than those below is a problem | |
| `version` | `1` | |
| `name` | A string of at most 80 characters | Trimmed; `New Harness` when empty or left out |
| `preset` | `littlewhale`, `deepseek`, `kilo`, or `unsloth` | `littlewhale` |
| `providers` | An array. Each id unique, starting with a letter or digit, holding letters, digits, dots, hyphens, or underscores, at most 128 characters | `[]` |
| `providers[].kind` | A non-empty string | |
| `providers[].api` | `openai`, `anthropic`, `google`, `azure`, or `other` | |
| `providers[].baseURL` | An http or https URL, or empty | `""` |
| `providers[].apiKey` | A problem: a definition holds no key; keys go to `engine.open` in `secrets` | |
| other provider fields | A problem | |
| `agents` | An array. Each id unique and shaped like a provider id | `[]` |
| `agents[].name` | A non-empty string of at most 80 characters | |
| `agents[].description`, `toolDescription`, `prompt` | Strings | `""` |
| `agents[].models` | An array | `[]` |
| `models[].providerId` | The id of one of the definition's providers | |
| `models[].modelId` | A non-empty string | |
| `models[].effort` | A string, when given | Left out: the model keeps its own |
| `models[].efforts` | A non-empty array of reasoning levels, each once: `none` or `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. The levels the model offers, which a route the runtime's catalog does not describe declares ([compile](../compile/README.md)) | Left out: the catalog's levels, or none |
| `models[].name` | A string, when given: what a provider's listing calls the model | |
| `models[].contextWindow`, `maxOutput` | Integers of 1 or more, when given: tokens, from a provider's listing | |
| `models[].input` | An array of `"text"` and `"image"`, each once | `["text"]` |
| `models[].price` | An object of US dollars per million tokens: `input`, `output`, `cacheRead`, `cacheWrite`, each a number of 0 or more, each optional. Another key is a problem. The cost-accounting feature prefers it to the runtime's catalog | |
| `models[].sampling` | An object: `temperature` 0–2, `topP` 0–1, `topK` an integer ≥ 0, `minP` 0–1, `presencePenalty` and `frequencyPenalty` −2–2, `repetitionPenalty` > 0, `maxTokens` an integer ≥ 1. Another key is a problem | |
| other model fields | A problem | |
| `agents[].tools` | An array of tool ids, each listed by some tool family, each once | `[]` |
| `agents[].mcpServers` | An array of names of the definition's `mcpServers`, each once: the servers whose tools the agent is given | Left out of the completed agent when not given |
| `agents[].launches` | An array of ids of the definition's agents: those the agent may launch, of the ones its swarm lets be launched. Empty, it launches none | Left out of the completed agent when not given: any its swarm lets be launched. Repeats kept once |
| other agent fields | A problem | |
| `swarms` | An array of 1 to 16 swarms. Each id unique and shaped like a provider id | |
| `swarms[].name` | A string of at most 80 characters | Trimmed; `New Swarm` when empty or left out |
| `swarms[].agents` | An array of 1 to 32 agents, each naming an existing agent | An agent listed twice is kept once, at its first place |
| `swarms[].agents[].startOnLaunch` | `true` or `false` | `false`; when no agent of the swarm starts on launch, the first does |
| `swarms[].agents[].memory` | An object: `fullContext`, `compactedContext`, `episodic`, `plans` each `none`, `read`, `write`, or `readwrite`; `dialogue` `none` or `read`. Another key is a problem | Each memory left out: the most access (`readwrite`, or `read` for `dialogue`) |
| `swarms[].switchModel`, `switchEffort`, `messaging` | `true` or `false` | `true` |
| `swarms[].subagents.enabled`, `stopOthers` | `true` or `false` | `false` |
| `swarms[].subagents.agentIds` | Agents of this swarm | Repeats kept once; the swarm's first agent when empty |
| `swarms[].subagents.parallel` | An integer from 1 to 16 | `1` |
| `swarms[].subagents.serial` | An integer from 1 to 100, or `null` for no limit | `4` |
| other swarm, swarm agent, or subagents fields | A problem | |
| `options` | `{ <feature id>: { <option id>: value } }`. An unknown feature or option is a problem; a value outside the option's kind and range is a problem naming what is allowed | Every option left out takes the preset's value |
| `agentOptions` | `{ <agent id>: { <feature id>: { <option id>: value } } }`. The agent must exist, and the option must be declared `perAgent: true` | Kept as given |
| `mcpServers` | An array of MCP servers: `name` (1 to 32 letters, digits, `-`, `_`; unique: its tools are `mcp__<name>__<tool>`), `title` (at most 80 characters), `transport` `stdio` (with `command`, optional `args` and `cwd`) or `http` (with an http(s) `url`), optional `enabled`. A field of the other transport, `env` or `headers` (secrets: [api.md](../docs/api.md#mcp-servers)), or another field is a problem | Left out of the completed definition when not given; `title` the name, `args` `[]`, `cwd` `""` (the environment), `enabled` `true` |
| `services` | `{ <service id>: { providerId, modelId, …settings } }`: models that are not chat models, for the tools that need them ([`services.mjs`](services.mjs)). The ids are `embeddings`, `image`, `video`, `speech`, and `transcription`; another id is a problem, and so is a provider the definition lacks or an empty `modelId`. Other fields are the service's settings, kept as given, such as `dimensions` for embeddings | Left out of the completed definition when not given |
| the lead | Some agent, in swarm order, starts on launch and has a model ([`leadOf`](check.mjs)) | |

### Option kinds

| Kind | A value is | Declared with |
|---|---|---|
| `toggle` | `true` or `false` | |
| `select` | The id of one of its choices | `choices: [{ id, label }]`, at least one, ids unique |
| `number` | An integer in `[min, max]`; `null` for no limit when `unlimited: true` | `min` < `max`, integers |
| `slider` | An integer percent in `[min, max]` | `min` < `max`, within 0–100 |
| `text` | A string | Optional `maxLength` |
| `list` | An array of strings | Optional `maxItems`, `maxLength` (per item) |
| `rules` | An array of objects, each holding every declared field and no other, each field valid | `fields: [{ id, kind, … }]`, each declared as an option of its kind (not `rules`); optional `maxItems` |

Every option carries `presets: { littlewhale, deepseek, kilo, unsloth }`, all four valid values, and may carry `perAgent: true` and `from: { deepseek, kilo, unsloth }`, which are strings. `problemsOfFeature(feature)` reports, as `{ path, message }`: a malformed or repeated id (a feature, option, behavior, or field id starts with a letter and holds letters, digits, hyphens, or underscores, so class ids can be built from it; a choice id may also start with a digit), a missing title or `compile`, a `declareTools` that is not a function, an unknown kind, a range that makes no sense, a select without choices, a rules option without fields, a limit that is not a positive integer, a missing or invalid preset value, a value for a preset that does not exist, a behavior without text or with an `on` other than `scripted`, `live`, or `manual`. `problemsOfFamily(family)` reports a malformed or repeated tool id, a tool without classes, a repeated class, a class with another `on`, and a missing title, tool list, or `compile`.

### Presets

`presetValues(features, presetId)` gives `{ [featureId]: { [optionId]: value } }`, copied. `matchPreset(features, options, against = "littlewhale")` gives `{ preset, changed }`: the id of the preset whose values equal `options` (`against` first when several do), or `null`; and the options that differ from `against`, as `[{ featureId, optionId }]`, which a client marks as changed.

## How it works

Every function is plain: it takes values and returns values, and touches no file. `checkDefinition` walks the definition once, field by field, collecting problems and building the completed definition beside it; a problem in one place never stops the check of another. The lead is only checked when the agents and swarms have no problem of their own, so one mistake is not reported twice.

## What it took from which project

The swarm's shape, limits, defaults, and rules are those of the Web interface's [`web/public/swarm.js`](../../web/public/swarm.js) (`normalizeSwarm`, `MEMORY_TYPES`, `LIMITS`), and the harness's name length and swarm count those of [`web/public/harness.js`](../../web/public/harness.js), so every harness the Web interface saves can be written as a definition. The option kinds `toggle`, `select`, `number`, and `slider` and their checks come from `harness.js`'s `valid`. Nothing was ported from Kilo Code or Unsloth Studio.

## Limits

- The Web interface drops agents and swarms that no longer exist; a definition reports them as problems instead, since a definition names its agents itself.
- Rules that tie two options of one feature together, such as a compaction keeping less recent context than its mark, belong to that feature: `checkDefinition` knows each option alone.
- A field of a `rules` option is always required; a rule cannot leave one out.
