# Workflows

Workflows that come with LittleWhale, shown in the **Workflows** view of the My Little Whale window inside a **LittleWhale** folder. The user's own workflows are kept in `~/.littlewhale/workflows.json`; these are predefined, read-only in the view, and can be duplicated into the user's own.

```
workflows/
  littlewhale/        LittleWhale's own workflows
    <name>.json
```

Each file holds one item in the shape the API takes (`web/README.md`, "Saved layout"), with a fixed `id` of its own. Predefined items may refer to each other and to the prompt and tool libraries by those ids and paths. The server lists them before the user's own and refuses to change or delete them.

The **Workflow Wizard** workflow is the one the Workflow Creator Wizard launches: the user and the Workflow Wizard harness, with an arrow each way. Its runs show on the desktop like any other run.
