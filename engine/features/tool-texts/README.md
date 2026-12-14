# tool-texts

## What it does

Gives one agent its own text for a tool's description, or for one of a tool's parameters' descriptions, while every other agent reads the library's. The agent's model requests offer the tool with that text; nothing else of the tool changes, and the tool runs as before. It reaches every tool a request offers: the engine's library tools and the tools a client declares (a board's, say).

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `toolTexts` (advanced, per agent) | rules `{ tool, parameter, text }` | `[]` | `[]` | `[]` | `[]` |

- `tool` names the tool as the request offers it.
- `parameter` empty: `text` is the tool's description. Otherwise `parameter` names one parameter, and `text` is its description; a parameter inside another is named with dots, through an array's items (`todos.content` is `todo_write`'s field `content` of each item of `todos`).
- Rules apply in order, so a later rule for the same text wins. A rule whose tool or parameter the request does not offer changes nothing.

```js
agentOptions: {
  lead: { "tool-texts": { toolTexts: [
    { tool: "write", parameter: "", text: "Write a whole file; read it first if it exists." },
    { tool: "read", parameter: "file_path", text: "The file's path, relative to the folder." },
  ] } },
}
```

Set in `agentOptions`, the texts are that agent's only. Set in `options`, they are every agent's.

Behaviors: `tool-description`, `parameter-description`, `client-tool` (see [`feature.mjs`](feature.mjs)).

## How it works

- [`feature.mjs`](feature.mjs) builds the rules of each agent that has some, by its preset id ([`rules.mjs`](rules.mjs) `rulesTable`), and, only when one has, mounts [`plugin.mjs`](plugin.mjs) at the root and adds the gateway transform.
- The plugin, around each of an agent's own model requests (`llm/stream` with no purpose), sets the request field `toolTexts` to the agent's preset id when that agent has rules. It keeps each agent's preset by its session id, dropped on `agent/disposed`.
- The transform ([`transforms.mjs`](transforms.mjs)) reads the field and rewrites the request's `tools` with `applyToolTexts`, in every wire shape the gateway forwards: Chat Completions (`tools[].function`), Responses and Anthropic Messages (`tools[]` with `parameters` or `input_schema`), and Gemini (`tools[].functionDeclarations[]`). The body it gets is not changed; a tool no rule touches is passed as it was.

## What it took from which project

Nothing: none of DeepSeek Harness, Kilo Code, or Unsloth Studio gives one agent its own text for a tool.

## Limits

- The texts change what the request offers. A text that repeats a tool's description elsewhere, such as the SDK a `ptc` presentation writes into the system prompt, keeps the library's.
- A rule naming a tool or a parameter the agent is not offered is not reported: the request offers what it offers, and the rule waits for it.
