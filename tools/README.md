# Tools

LittleWhale's tool library, shown in the **Tools** view of the My Little Whale window. A tool is a capability an agent can be given: a name the model calls, a description, and parameters. Each folder becomes a folder in the view, and each tool is one JSON file.

The library holds **one tool per job**: the tools LittleWhale's engine, Little Whale Harness ([`engine`](../engine/README.md)), runs or will run. [`engine/docs/provenance.md`](../engine/docs/provenance.md) records how each job's tool was chosen among DeepSeek Harness's, Kilo Code's, and Unsloth Studio's, which tools did the same job, and which were left out and why.

## What the model is told

**A tool's file and its prompt show exactly the description and parameters a model receives.** A user choosing an agent's tools reads what the agent's model will read. One agent may be given other texts for a tool, or a tool under another name that runs one of its tools, by a harness option set for that agent, as a trained version sets them (**Tool texts** and **Tool aliases**, [docs/harnesses.md](../docs/harnesses.md)); the library's file stays as it is. The engine's end-to-end test [`engine/e2e/library.e2e.mjs`](../engine/e2e/library.e2e.mjs) holds the library to it: it opens harnesses that offer every tool of every family (under each preset with the options that add to a tool on, under the defaults, with tools presented as programs, and as a Ralph worker), and compares each tool in the requests the scripted model received with its file:

- the description is the prompt's text, front matter and `## Parameters` left out. Where the text changes with the run, the prompt says how, as the [prompt library](../prompts/README.md) writes it: `{{name}}` for what the engine fills in, `## <condition>` sections for text that differs by condition (the request must hold the text before the first heading, one condition's text, or that text followed by a sentence a condition appends), and a paragraph that starts "The harness appends" for a list the engine appends;
- each parameter the model receives is in `parameters`, with the same type, the same `required`, and the same description (where `{{name}}` stands for what the engine fills in);
- each parameter in `parameters` reaches the model in at least one of those requests: an option may withhold one, such as `sandbox_permissions` without a sandbox, but the library lists none the engine never sends;
- `structured_output`'s parameters are the schema each caller asks for, so only its description is compared.

The Unreal toolsets are not functions in a tool list: an agent reaches them through the Unreal MCP server's `call_tool` ([`engine/tools/unreal`](../engine/tools/unreal/README.md)). For them, what the model is told is the guide in its system prompt, their `guidance`, which the test finds there, and the toolsets' own descriptions and schemas, which Epic's registry builds inside the editor from the Python files; the test compares their files with those files' signatures and docstrings.

Where a project's text speaks of something the engine does not have (an editor, a panel beside a chat, its own galleries and ids, a tool no family runs), the engine's text changes it with the fewest words, and the tool is no longer kept as the project defines it: it is **adapted**. Its file moves to `littlewhale/<category>/`, with its own prompt under [`prompts/littlewhale/tools`](../prompts/littlewhale/tools/) and a `source` that names the project's tool; the project's license is honored in [`littlewhale/NOTICE.md`](littlewhale/NOTICE.md) and the license files beside it; `consolidation.json` records the move; and the project's own prompt stays under `prompts/vendor/` as the reference of what that project sends. The adapted tools are `notebook_read`, `notebook_edit`, `notebook_execute`, and `repo_clone` (Kilo Code), and `generate_audio`, `transcribe`, `analyze_audio`, `browser_navigate`, `browser_scroll`, `browser_press_key`, `browser_screenshot`, `browser_history`, and `browser_tabs` (Unsloth Studio); provenance.md says what each one's text changes.

**When a tool is offered.** A file's `availability` says when its own project offers the tool, which is not when LittleWhale does. When LittleWhale offers it is the engine's: each family declares a tool's `needs` (a platform, a program, a client capability, a service) and `when` (an option, the agent's swarm, or the client, completing "Offered to an agent whose tools list it, when …"), and `engine.tools()` returns both. The Tools view shows the engine's words as **Offered**, and a vendor file's `availability` as that project's.

```
tools/
  consolidation.json         what became of each tool the library held before it kept one per job (below)
  vendor/                    tools kept as another project defines them
    <project>/               deepseek-harness, kilo, unsloth-studio
      <category>/            what the tool is for (below)
        <tool-id>.json
  littlewhale/               LittleWhale's own tools, the tools merged from several projects' tools, and the adapted ones
    NOTICE.md, LICENSE.kilo  whose tools were adapted, and their licenses
    <category>/
      <tool-id>.json
```

## Consolidation

The library once held every tool of the three projects side by side. [`consolidation.json`](consolidation.json) is the machine-readable form of provenance.md's tables: one entry in `tools` per tool file the library holds or held, with its `path`, its `id`, and its `decision`:

| Decision | Meaning | The file |
|---|---|---|
| `kept` | The engine runs this tool for its job | Stays |
| `moved` | The same tool's file is now at `to`, an entry that is `kept`: a tool the engine adapts moves from `vendor/` to `littlewhale/` | Moved |
| `merged` | Another tool does its job now: `into` lists the library paths of the tools that do, more than one when its job is split among them; `note` adds provenance.md's remark, when it has one | Deleted |
| `left-out` | No tool does its job: `reason` says why, in provenance.md's words | Deleted |

`pending` lists LittleWhale's merged tools whose files their tool families have not written yet, with the tools each `merges`; a merged tool's `into` may name one. The prompts of deleted tools stay in the [prompt library](../prompts/README.md), as a reference of what the other harnesses send.

Saved agents name their tools by library path. The Web server moves an agent's paths with this file when it reads the agent: a moved path becomes its `to`, without a note, since the agent keeps the same tool; a merged path becomes the paths in its `into`; a left-out one is dropped (see [`web/README.md`](../web/README.md), "Agents"). A test (`web/tests/tool-library.test.mjs`) checks that the library holds a file for each kept tool and none for a tool not kept, that every kept tool's prompts resolve, that every tool an engine family lists has a file, and that an agent naming a moved tool's old path gets the tool.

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
| `source` | Where the tool is defined, relative to its project's repository; for an adapted tool, the engine's file and the project's tool it adapts |
| `availability` | When the project offers the tool to the model: always, in a mode, when configured, on a platform… For an adapted tool, how LittleWhale's differs. When LittleWhale offers it is the engine's (above) |
| `experimental` | Whether it comes from an experimental package or feature |
| `prompt` | The prompt library file holding the description the model sees, relative to `prompts/`; `null` if there is none |
| `guidance` | Prompt library files of system-prompt sections or reminders about this tool, relative to `prompts/` |
| `parameters` | The tool's input parameters, as the model receives them |

A parameter has `name`, `type` (`string`, `integer`, `number`, `boolean`, `object`, `array<string>`, `"a" \| "b"` for an enum, …), `required`, `description` (verbatim; `""` when the schema has none), and optionally `default`, and for an `object` LittleWhale's own tools pass on, `additionalProperties`. A nested field is named by its path: `edits[].oldText`, `options.timeout`.

`README.md`, `VENDORED.md`, `consolidation.json`, and license files do not show in the view. Each folder under `vendor/` names its source in its `VENDORED.md` ([DeepSeek Harness](vendor/deepseek-harness/VENDORED.md), [Kilo Code](vendor/kilo/VENDORED.md), [Unsloth Studio](vendor/unsloth-studio/VENDORED.md)).

## Adding a tool

A tool's description is written by [the maxims LittleWhale is built by](../docs/maxims.md): read them before you write one.

A tool is added with the engine's tool family that runs it: [Adding a tool family](../engine/DEVELOPMENT.md#adding-a-tool-family) says how its file here, its prompt, and its tests are written.
