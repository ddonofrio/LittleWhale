# tool-guidance

## What it does

Decides what the system prompt says about using the agent's tools, beside each tool's description:

- **LittleWhale's lines:** one opening line and one short line per kind of tool the agent has, naming the tool; shorter still for a small model.
- **DeepSeek Harness's sections:** each tool plugin's own guidance section.
- **Unsloth Studio's nudge:** one paragraph on when to use tools, with tips for the code, web, canvas, research, and memory tools offered; its web tip is shorter for a small model.
- **None:** only the descriptions.

Two more nudges, when their tools are offered: grounding answers in attached documents (`knowledge_search`), naming the documents, and searching a compacted conversation (`knowledge_search`, scope `conversation`, with the [conversation archive](../conversation-archive/README.md) searchable for the agent) after a compaction. Unsloth Studio's texts name its `search_knowledge_base` and `search_conversation`; here they name `knowledge_search`.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `toolGuidance` (per agent) | select `littlewhale` \| `deepseek-sections` \| `unsloth-nudge` \| `none` | `littlewhale` | `deepseek-sections` | `none` | `unsloth-nudge` |
| `compactBelowParamsB` (advanced; with `littlewhale` or `unsloth-nudge`) | number 0–1000 | 9 | 9 | 9 | 9 |
| `groundingNudge` (per agent) | toggle | on | off | off | on |
| `compactionNudge` (per agent) | toggle | on | off | off | on |

```js
options: { "tool-guidance": { toolGuidance: "littlewhale", compactBelowParamsB: 9, groundingNudge: true, compactionNudge: true } }
```

A model is small when its id gives a size under `compactBelowParamsB` billion parameters, read as Unsloth Studio reads it: active parameters (`a3b`), then effective (`e4b`), then total (`8b`, `360m`); an id without a size is not small. 0 never shortens.

LittleWhale's lines, from [`rules.mjs`](rules.mjs), name only the tools the agent has, also where one line speaks of two (an agent with `grep` and no `glob` reads `Find text in files with grep before you read them one by one.`). For an agent with `read` and `web_fetch`:

```
Call a tool when it gets you a fact, a file, or a result you do not have. Otherwise answer directly.
Read a file with read before you describe or change it.
Use web_fetch to read a web page whose address you know.
```

### For other features: the attached documents

The grounding nudge names the documents a `littlewhaleAttachments` service lists, when a feature provides one: `ctx.provide("littlewhaleAttachments", { names(session) { return [...] } })`, newest first. The names are cleaned, escaped, and capped as Unsloth Studio does (40 names, 120 characters each, 2,000 bytes), followed by a sentence saying they are data.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted in each agent's preset. It registers the `littlewhale:tool-guidance` section in the `toolGuidance` slot of system-prompt-assembly; its text is computed at each assembly from the tools DeepSeek Harness offers the agent there (`toolSet.view(agent)`), less the library tools it was not given, which a plugin may register with one it was (DeepSeek Harness's search plugin registers `glob` with `grep`), and the model id. Unless the mode is `deepseek-sections`, it empties DeepSeek Harness's `tool:*` sections after the other `system-prompt/assemble` listeners. The compaction nudge follows the session's `plugin:littlewhale/compaction-strategy` records with `changed`; the checkpoint sentence follows a `checkpoint` one.

## What it took from which project

- **Unsloth Studio** (AGPL-3.0, commit 2453070): `_build_tool_action_nudge` and its tips, the project-folder tip, the grounding nudge with its roster, the compaction and checkpoint nudges (`routes/inference.py`), and the size rule (`utils/models/model_config.py`). Its `terminal`, `python`, and `edit_file` are read as LittleWhale's `bash`/`pwsh`, `run_code`, and `edit`/`apply_patch`/`write`.
- **DeepSeek Harness:** its tool sections, kept as they are.
- **Kilo Code:** none; its tools carry their guidance in their descriptions.

## Limits

- Under `deepseek-sections` DeepSeek Harness's own sections are kept as they are, that of a tool registered with another the agent has included.
- Unsloth Studio's full-access tip is never sent: the engine always confines tools to the environment folder. Its skills catalog is the skills feature's.
- The compaction state is kept in memory: after a node restart the nudge returns with the next compaction.
