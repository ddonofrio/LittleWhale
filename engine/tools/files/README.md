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
| `read` | `file_path`, `offset`, `limit` | `valid`, `long-line`, `boundary`, `failure` |
| `read_image` | `file_path`; the agent's model must declare `input: ["text", "image"]` | `valid`, `failure` |
| `write` | `file_path`, `content` | `valid`, `boundary`, `live` |
| `edit` | `file_path`, `old_string`, `new_string`, `replace_all` | `valid` |
| `apply_patch` | `input`: a patch with `*** Add File:`, `*** Update File:`, `*** Delete File:`, `*** Move to:` | `valid` |
| `glob` | `pattern`, `path` | `valid`, `empty`, `engine-folder` |
| `grep` | `pattern`, `path`, `include` | `valid`, `long-line`, `empty`, `failure` |

`engine-folder` is a listing in a folder that holds a `.littlewhale` folder, at its top or deeper, or kept under one. `boundary` is tested for one reading and one writing tool; the environment feature's tests cover the rule for each value of `outside`. `invalid-arguments` and `limits` are DeepSeek Harness's own behavior and get classes when a feature changes them.

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-fs` in the agent's preset with only the agent's tools switched on (`read`, `readImage`, `write`, `edit`, `applyPatch`), and `@deepseek-ai/dsh-tool-fs-search` (`sampleOverCapGlobResults: false`) when it has `glob` or `grep`. The plugins register each tool under its library id; the surface maps each id to itself, so the agent sees only its own tools. The root rows `tool-fs` and `tool-fs-search` are off ([`compile/baseline.mjs`](../../compile/baseline.mjs)). Paths resolve against the environment, the file sandbox's `cwd`; ripgrep is DeepSeek Harness's packaged one.

What a `write` or an `edit` may do from what the agent's session has read is the [read-before-edit](../../features/read-before-edit/README.md) feature's: it is that feature that lets a `write` create again a file the agent read and then removed, since a whole-file write over nothing has nothing to lose.

What LittleWhale keeps inside an agent's folder, the `.littlewhale` folder, is not the project's: it holds the private home and temp given to the processes an agent starts ([process-environment](../../features/process-environment/README.md), [os-sandbox](../../features/os-sandbox/README.md)), and LittleWhale's own records. `glob` runs ripgrep with `--no-ignore --hidden` and leaves out only version-control folders, so it would list npm's logs and Node's compile cache as the project's files, and, ordered by modification time and cut at 100 paths, let them take the project's places. So the family mounts a root plugin, [`plugin.mjs`](plugin.mjs) (`littlewhale-files`), for an agent with `read`, `glob`, or `grep`. When a glob call's value lists a path in a `.littlewhale` folder inside the folder searched ([`listing.mjs`](listing.mjs), the folder name being the pull-request tools' `ENGINE_FOLDER`), it returns from `tools/execute` the value without those paths, in the same order; the tool pipeline renders it again through `glob`'s own output contract, and `glob`'s own post-execute saves the complete list when the rest is past the cap. The model reads what the call would give if the folder were not there: the same order, the cap counted over the project's files, `No files found` when only the folder matched, and nothing of it when the call's own `path` points inside it. The folders above the search do not count: they are where the agent's folder itself is kept, and LittleWhale's home is a `.littlewhale` folder too, so a path listed outside the working directory, which `glob` gives absolute, is judged by its folders below the call's `path`. A listing with no such path is left as the tool gave it. Nothing is refused, and no other tool is touched.

A search that ran over no file has succeeded. `tool-fs-search` answers it as ripgrep ends it: with an explicit `path`, ripgrep exits 1 and the result is `No matches found`; with no `path`, ripgrep prints "No files were searched" and exits 2, the status of every error, and the tool fails with `grep search failed (exit 2)`. So the same root plugin, for an agent with `grep`, looks again: when a grep call found no match or failed with `SEARCH_FAILED`, it runs ripgrep's `--files` with the call's `include` and `path`, in the agent's working directory, and reads only its exit status ([`search.mjs`](search.mjs)): 1, no file listed, makes the call a success with no match (`tools/execute`) whose result says so (`tools/post-execute`):

- with a filter: `No file in the folder matches the filter "*.{html,js,ts}", so nothing was searched (hidden and git-ignored files are skipped).`, naming the `path` in place of "the folder" when one was given;
- without one: `There is no file to search in the folder (hidden and git-ignored files are skipped).`

A listing that finds a file leaves the result as the tool gave it (`No matches found`, or the failure with ripgrep's reason), and so does one that cannot list, such as a `path` that does not exist. A pattern ripgrep cannot compile fails as `SEARCH_INVALID_PATTERN` and is not looked at. `glob` needs none of this: `rg --files` exits 1 when no file matches, in an empty folder as well, and the tool answers `No files found`.

A match in a very long line, such as a data file written on one line, is shown where it is. `tool-fs-search` keeps the first 2,000 bytes of a matched line, where the match may not be. The same root plugin takes the lines past that, asks ripgrep for the positions of the pattern in them (one run for all, on its standard input, since ripgrep's patterns are not JavaScript's), and hands the tool, from `tools/execute`, an excerpt in place of each ([`long-lines.mjs`](long-lines.mjs)): the text around as many matches as fit in the same 2,000 bytes, from the first, at least 80 bytes on each side, with `[...]` where text was left out:

```
data.json
Line 1: [a line of 812345 characters, cut to the text around its 2 matches] [...] {"id":17,"name":"Elm"} [...] {"id":901,"name":"Elm"} [...]
```

When they do not all fit it says so: `cut to the text around the first 9 of its 40 matches; a narrower pattern shows others`. Shorter lines stay as they are, and a call a program makes ([code](../code/README.md)) gets its lines whole.

`read` returns the first 2,000 characters of a line, and its `offset` and `limit` count lines, so it cannot give the rest of a longer one. For such a line the root plugin asks the file service how long it is, and hands the tool, from `tools/execute`, the line's beginning with what the model needs to choose its next call, in place of `... (line truncated to 2000 chars)`:

```
1: [{"id":0,"name":"Oak"},… [...] [the first 2000 of this line's 812345 characters; grep with a pattern shows the text around each match in it]
```

An agent that lacks `grep` is told only the length: the plugin's row names the presets that have it. When the length cannot be told, because the file changed or went since the read, the line stays as the tool gave it, and so does the result of a call a program makes.

## What it took from which project

The tools are DeepSeek Harness's (MIT), mounted as LittleWhale's `web/runtime/dsh-patch.mjs` mounts them.

## Limits

- `read` gives only the beginning of a line longer than 2,000 characters; what is further in is reached with `grep`. Its parameters cannot carry a place inside a line: `offset` and `limit` count lines, and a number that meant characters in some files would be read wrongly in the others.
- A read that cut a line reads the file once more, up to the last line it cut, to count its characters.
- Only `write` has a live test.
- The listing that tells a search with no file from a failed one costs one more ripgrep run, only for a grep call that found nothing; it stops at the first file listed.
- `glob` still walks the `.littlewhale` folder and drops its paths afterwards, so they share the tool's 20 MB raw-output budget and its time-out with the project's; a folder whose plumbing alone passed them would fail the call. Leaving it out costs no extra ripgrep run.
- `glob`'s description, DeepSeek Harness's, says it lists hidden and ignored files; that holds for the project's files, and the `.littlewhale` folder is the one hidden folder it leaves out besides version control's.
- `glob` and `grep` come together: mounting `tool-fs-search` registers both, and the surface hides the one the agent lacks.
