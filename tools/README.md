# Tools

LittleWhale's tool library, shown in the **Tools** view of the My Little Whale window. A tool is a capability an agent can be given: a name the model calls, a description, and parameters. Each folder becomes a folder in the view, and each tool is one JSON file.

The library holds **one tool per job**: the tools LittleWhale's engine, Little Whale Harness ([`engine`](../engine/README.md)), runs or will run. [`engine/docs/provenance.md`](../engine/docs/provenance.md) records how each job's tool was chosen among DeepSeek Harness's, Kilo Code's, and Unsloth Studio's, which tools did the same job, and which were left out and why.

```
tools/
  consolidation.json         what became of each tool the library held before it kept one per job (below)
  vendor/                    tools kept as another project defines them
    <project>/               deepseek-harness, kilo, unsloth-studio
      <category>/            what the tool is for (below)
        <tool-id>.json
  littlewhale/               LittleWhale's own tools, and the tools merged from several projects' tools
    <category>/
      <tool-id>.json
```

## Consolidation

The library once held every tool of the three projects side by side. [`consolidation.json`](consolidation.json) is the machine-readable form of provenance.md's tables: one entry in `tools` per tool file the library held then, with its `path`, its `id`, and its `decision`:

| Decision | Meaning | The file |
|---|---|---|
| `kept` | The engine runs this tool for its job | Stays |
| `merged` | Another tool does its job now: `into` lists the library paths of the tools that do, more than one when its job is split among them; `note` adds provenance.md's remark, when it has one | Deleted |
| `left-out` | No tool does its job: `reason` says why, in provenance.md's words | Deleted |

`pending` lists LittleWhale's merged tools whose files their tool families have not written yet, with the tools each `merges`; a merged tool's `into` may name one. The prompts of deleted tools stay in the [prompt library](../prompts/README.md), as a reference of what the other harnesses send.

Saved agents name their tools by library path. The Web server moves an agent's paths with this file when it reads the agent: a merged path becomes the paths in its `into`, a left-out one is dropped (see [`web/README.md`](../web/README.md), "Agents"). A test (`web/tests/tool-library.test.mjs`) checks that the library holds a file for each kept tool and none for a tool not kept, that every kept tool's prompts resolve, and that every tool an engine family lists has a file.

## Categories

The same categories in every project, so their tools can be compared. A tool goes in the first category that fits.

| Folder | For | Examples |
|---|---|---|
| `files` | Reading, writing, editing, and finding files | read, write, edit, apply_patch, glob, grep |
| `shell` | Running commands and processes | bash, pwsh, jobs, terminals |
| `web` | The web and browsers | web_search, web_fetch, browser_* |
| `agents` | Other agents | subagent, team tasks, workflows, messages between agents |
| `planning` | Planning and tracking work, and asking the user | todo lists, plan mode, goals, questions |
| `memory` | A swarm's shared memory and agents' contexts | memory read and write, contexts, dialogue |
| `schedule` | Acting later | schedules |
| `code` | Running code and notebooks | run_code, python, notebooks, code mode |
| `media` | Images, video, audio, and charts | image and video generation, image reading, speech |
| `computer-use` | Operating a desktop | computer |
| `mcp` | MCP servers and their resources | MCP resource tools, MCP tool search |
| `knowledge` | Searching documents, code, or conversations | knowledge search, session search, LSP |
| `other` | Anything else | |

## Tool files

```json
{
  "id": "read",
  "name": "Read",
  "summary": "Reads a text file, or a range of its lines.",
  "category": "files",
  "source": "packages/fs/tool-fs/src/read.ts:40",
  "availability": "Always offered.",
  "experimental": false,
  "prompt": "vendor/deepseek-harness/tools/read.md",
  "guidance": ["vendor/deepseek-harness/system-prompt/read.md"],
  "parameters": [
    { "name": "path", "type": "string", "required": true, "description": "…" },
    { "name": "offset", "type": "integer", "required": false, "description": "…", "default": 1 }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | The tool's name as the model sees it |
| `name` | A readable name for people |
| `summary` | One or two sentences, for people, on what the tool does |
| `category` | The category folder it is in |
| `source` | Where the tool is defined, relative to its project's repository |
| `availability` | When the project offers the tool to the model: always, in a mode, when configured, on a platform… |
| `experimental` | Whether it comes from an experimental package or feature |
| `prompt` | The prompt library file holding the description the model sees, relative to `prompts/`; `null` if there is none |
| `guidance` | Prompt library files of system-prompt sections or reminders about this tool, relative to `prompts/` |
| `parameters` | The tool's input parameters, verbatim from its schema |

A parameter has `name`, `type` (`string`, `integer`, `number`, `boolean`, `object`, `array<string>`, `"a" \| "b"` for an enum, …), `required`, `description` (verbatim; `""` when the schema has none), and optionally `default`. A nested field is named by its path: `edits[].oldText`, `options.timeout`.

`README.md`, `VENDORED.md`, `consolidation.json`, and license files do not show in the view.
