# Prompts

LittleWhale's prompt library, shown in the **Prompts** view of the My Little Whale window. Each folder becomes a folder in the view, and each prompt is one Markdown file.

```
prompts/
  vendor/                 prompts other agent harnesses send to their models, for reference
    deepseek-harness/     DeepSeek Harness (vendor/deepseek), MIT
    kilo/                 Kilo Code, MIT
    unsloth-studio/       Unsloth Studio, AGPL-3.0
  littlewhale/            LittleWhale's own prompts
    tools/                the descriptions of the tools in tools/littlewhale
    agents/               the prompts of LittleWhale's predefined agents, in agents/littlewhale, one subfolder per group (kanban/, little-coder/, self-improvement/, training/, workflow-wizard/)
    docs/                 guides agents read, such as how a workflow is built, for the Workflow Wizard
```

The organization is still open; folders can be added, renamed, or moved freely, and the view follows them.

## Prompt files

A prompt of LittleWhale's own is written by [the maxims LittleWhale is built by](../docs/maxims.md): read them before you write one.

A prompt file starts with front matter, followed by the prompt text:

```markdown
---
name: Bash
source: packages/shell/tool-bash/src/index.ts:42
kind: tool
used: Sent as the bash tool's description in every turn that offers the tool.
---

Run a shell command…
```

| Field | Meaning |
|---|---|
| `name` | The name shown under the icon and in the prompt's window; without it, or when it is empty, the file name |
| `source` | Where the text comes from, relative to the project it was copied from |
| `kind` | What sort of prompt it is: a system-prompt section, a tool description, a task prompt, an agent or mode, … |
| `used` | When it is sent to a model |

One file may hold several prompts, each under a `# <heading>`, which agents take one by one as sections: the leads of the Kanban boards' teams each take the sections of `littlewhale/agents/kanban/board-lead.md` they need.

Code interpolations in copied prompts are written as `{{variable}}`. Text that changes with a condition keeps each variant under a `## <condition>` heading.

Files without front matter, and `README.md` and `VENDORED.md`, do not show in the view.

## Vendored prompts

Each folder under `vendor/` is a verbatim copy from another project and keeps that project's license file and a `VENDORED.md` that names the source commit ([DeepSeek Harness](vendor/deepseek-harness/VENDORED.md), [Kilo Code](vendor/kilo/VENDORED.md), [Unsloth Studio](vendor/unsloth-studio/VENDORED.md)). [`littlewhale/tools/NOTICE.md`](littlewhale/tools/NOTICE.md) names the projects whose tool descriptions LittleWhale's own prompts adapt, with their licenses. These copies are a reference: they do not change what LittleWhale or the vendored code sends, and must be refreshed by hand when their source changes.
