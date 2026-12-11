# files

## What it does

The tools that read, write, edit, and search files: `read`, `read_image`, `write`, `edit`, `apply_patch`, `glob`, `grep`. Their library entries are in [`tools/vendor/deepseek-harness`](../../../tools/vendor/deepseek-harness/).

## How to use it

Name the tools in an agent's `tools`:

```js
agents: [{ id: "writer", tools: ["read", "write", "edit", "glob", "grep"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `read` | `file_path`, `offset`, `limit` | `valid`, `boundary`, `failure` |
| `read_image` | `file_path`; the agent's model must declare `input: ["text", "image"]` | `valid`, `failure` |
| `write` | `file_path`, `content` | `valid`, `boundary`, `live` |
| `edit` | `file_path`, `old_string`, `new_string`, `replace_all` | `valid` |
| `apply_patch` | `input`: a patch with `*** Add File:`, `*** Update File:`, `*** Delete File:`, `*** Move to:` | `valid` |
| `glob` | `pattern`, `path` | `valid` |
| `grep` | `pattern`, `path`, `include` | `valid` |

`boundary` is tested for one reading and one writing tool; the environment feature's tests cover the rule for each value of `outside`. `invalid-arguments` and `limits` are DeepSeek Harness's own behavior and get classes when a feature changes them.

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-fs` in the agent's preset with only the agent's tools switched on (`read`, `readImage`, `write`, `edit`, `applyPatch`), and `@deepseek-ai/dsh-tool-fs-search` (`sampleOverCapGlobResults: false`) when it has `glob` or `grep`. The plugins register each tool under its library id; the surface maps each id to itself, so the agent sees only its own tools. The root rows `tool-fs` and `tool-fs-search` are off ([`compile/baseline.mjs`](../../compile/baseline.mjs)). Paths resolve against the environment, the file sandbox's `cwd`; ripgrep is DeepSeek Harness's packaged one.

## What it took from which project

The tools are DeepSeek Harness's (MIT), mounted as LittleWhale's `web/runtime/dsh-patch.mjs` mounts them.

## Limits

- Only `write` has a live test.
- `glob` and `grep` come together: mounting `tool-fs-search` registers both, and the surface hides the one the agent lacks.
