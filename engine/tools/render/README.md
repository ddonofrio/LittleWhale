# render

## What it does

Hands files to the person: `present` records files as the session's deliverables and asks the client to show them.

## How to use it

```js
agents: [{ id: "writer", tools: ["write", "present"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `present` | `files`: 1 to 8 of `{ path, description }` | `valid`, `invalid-arguments`, `failure`, `limits`, `live` |

The client receives a `show` event, `{ what: "file", session, turn, files }`, for each successful call.

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-present` (row `tool-present`) and the family's plugin (`plugin.mjs`, row `littlewhale-render`) in the agent's preset. The plugin listens for `present`'s results and emits `show` with the data `show.mjs` builds from them.

## What it took from which project

`present` is DeepSeek Harness's (MIT); the `show` event is LittleWhale's.

## Limits

- `boundary` is not declared: the environment feature's rule does not read `present`'s `files[].path`, so a file outside the environment can be presented. The rule belongs to that feature.
