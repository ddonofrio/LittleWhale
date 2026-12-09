# Tools

LittleWhale's tool library, shown in the **Tools** view of the My Little Whale window. A tool is a capability an agent can be given: a name the model calls, a description, and parameters. Each folder becomes a folder in the view, and each tool is one JSON file.

```
tools/
  vendor/                    the tools other agent harnesses give their models, for reference
    <project>/               deepseek-harness, kilo, unsloth-studio
      <category>/            what the tool is for (below)
        <tool-id>.json
  littlewhale/               LittleWhale's own tools, which a swarm gives its agents
    <category>/
      <tool-id>.json
```

## Categories

The same categories in every project, so their tools can be compared. A tool goes in the first category that fits.

| Folder | For | Examples |
|---|---|---|
| `files` | Reading, writing, editing, and finding files | read, write, edit, apply_patch, glob, grep |
| `shell` | Running commands and processes | bash, pwsh, background processes, jobs |
| `web` | The web and browsers | web_search, web_fetch, browser_* |
| `agents` | Other agents | subagent, task, team, agent manager, messages between agents |
| `planning` | Planning and tracking work, and asking the user | todo lists, plan mode, goals, questions, suggestions |
| `memory` | Remembering across sessions | memory save and recall |
| `schedule` | Acting later | cron, wakeups, schedules |
| `code` | Running code and notebooks | run_code, python, notebooks, code mode |
| `media` | Images, video, audio, and charts | image and video generation, image viewing, speech |
| `computer-use` | Operating a desktop | computer, cua |
| `mcp` | MCP servers and their resources | MCP resource tools, MCP tool search |
| `knowledge` | Searching documents, code, or conversations | knowledge base, semantic search, conversation search, LSP |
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

`README.md`, `VENDORED.md`, and license files do not show in the view.
