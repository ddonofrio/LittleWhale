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
| `glob` | `pattern`, `path` | `valid`, `empty` |
| `grep` | `pattern`, `path`, `include` | `valid`, `empty`, `failure` |

`boundary` is tested for one reading and one writing tool; the environment feature's tests cover the rule for each value of `outside`. `invalid-arguments` and `limits` are DeepSeek Harness's own behavior and get classes when a feature changes them.

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-fs` in the agent's preset with only the agent's tools switched on (`read`, `readImage`, `write`, `edit`, `applyPatch`), and `@deepseek-ai/dsh-tool-fs-search` (`sampleOverCapGlobResults: false`) when it has `glob` or `grep`. The plugins register each tool under its library id; the surface maps each id to itself, so the agent sees only its own tools. The root rows `tool-fs` and `tool-fs-search` are off ([`compile/baseline.mjs`](../../compile/baseline.mjs)). Paths resolve against the environment, the file sandbox's `cwd`; ripgrep is DeepSeek Harness's packaged one.

What a `write` or an `edit` may do from what the agent's session has read is the [read-before-edit](../../features/read-before-edit/README.md) feature's: it is that feature that lets a `write` create again a file the agent read and then removed, since a whole-file write over nothing has nothing to lose.

A search that ran over no file has succeeded. `tool-fs-search` answers it as ripgrep ends it: with an explicit `path`, ripgrep exits 1 and the result is `No matches found`; with no `path`, ripgrep prints "No files were searched" and exits 2, the status of every error, and the tool fails with `grep search failed (exit 2)`. So, for an agent with `grep`, the family mounts a root plugin, [`plugin.mjs`](plugin.mjs) (`littlewhale-files`). When a grep call found no match or failed with `SEARCH_FAILED`, it runs ripgrep's `--files` with the call's `include` and `path`, in the agent's working directory, and reads only its exit status ([`search.mjs`](search.mjs)): 1, no file listed, makes the call a success with no match (`tools/execute`) whose result says so (`tools/post-execute`):

- with a filter: `No file in the folder matches the filter "*.{html,js,ts}", so nothing was searched (hidden and git-ignored files are skipped).`, naming the `path` in place of "the folder" when one was given;
- without one: `There is no file to search in the folder (hidden and git-ignored files are skipped).`

A listing that finds a file leaves the result as the tool gave it (`No matches found`, or the failure with ripgrep's reason), and so does one that cannot list, such as a `path` that does not exist. A pattern ripgrep cannot compile fails as `SEARCH_INVALID_PATTERN` and is not looked at. `glob` needs none of this: `rg --files` exits 1 when no file matches, in an empty folder as well, and the tool answers `No files found`.

## What it took from which project

The tools are DeepSeek Harness's (MIT), mounted as LittleWhale's `web/runtime/dsh-patch.mjs` mounts them.

## Limits

- Only `write` has a live test.
- The listing that tells a search with no file from a failed one costs one more ripgrep run, only for a grep call that found nothing; it stops at the first file listed.
- `glob` and `grep` come together: mounting `tool-fs-search` registers both, and the surface hides the one the agent lacks.
