# Workflows

Workflows that come with LittleWhale, shown in the **Workflows** view of the My Little Whale window inside a **LittleWhale** folder, and other projects' in a **Vendor** folder. The user's own workflows are kept in `~/.littlewhale/workflows.json`; these are predefined, read-only in the view, and can be duplicated into the user's own.

```
workflows/
  littlewhale/              LittleWhale's own workflows
    <name>.json
  vendor/                   other projects' workflows, as each project defines them by default
    deepseek-harness/       DeepSeek Harness (MIT)
    kilo/                   Kilo Code (MIT)
    unsloth-studio/         Unsloth Studio (AGPL-3.0)
      <name>.json
      LICENSE               the project's license
      VENDORED.md           where each value comes from
```

Each file holds one item in the shape the API takes (`web/README.md`, "Saved layout"), with a fixed `id` of its own. Predefined items may refer to each other and to the prompt and tool libraries by those ids and paths. The server lists them before the user's own and refuses to change or delete them.

The **Workflow Wizard** workflow is the one the Workflow Creator Wizard launches: the user and the Workflow Wizard harness, with an arrow each way. Its runs show on the desktop like any other run.

## Other projects' workflows

Each folder under `vendor/` models, in LittleWhale's terms, what one project ships: the agents of its presets or modes, the swarms that say who launches whom, the harnesses that hold the project's preset with the changes each variant makes, and a workflow to chat with each harness. They are examples of how to model a coding agent in LittleWhale, and run as they are once their agents have a model. [`agents/vendor/<project>/VENDORED.md`](../agents/vendor) records, for each project, which source line each value comes from and what LittleWhale cannot reproduce yet; `web/tests/catalog.test.mjs` checks that every item refers only to what exists and that each harness differs from its project's preset only as listed there.
