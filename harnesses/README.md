# Harnesses

Harnesses that come with LittleWhale, shown in the **Harnesses** view of the My Little Whale window inside a **LittleWhale** folder, and other projects' in a **Vendor** folder. The user's own harnesses are kept in `~/.littlewhale/harnesses.json`; these are predefined, read-only in the view, and can be duplicated into the user's own.

```
harnesses/
  littlewhale/              LittleWhale's own harnesses
    <name>.json
  vendor/                   other projects' harnesses, as each project defines them by default
    deepseek-harness/       DeepSeek Harness (MIT)
    kilo/                   Kilo Code (MIT)
    unsloth-studio/         Unsloth Studio (AGPL-3.0)
      <name>.json
      LICENSE               the project's license
      VENDORED.md           where each value comes from
```

Each file holds one item in the shape the API takes (`web/README.md`, "Saved layout"), with a fixed `id` of its own: its name, its swarms, and `options`, a value for every engine option by feature (an option left out takes LittleWhale's value), with `agentOptions` for agents' own values. Predefined items may refer to each other and to the prompt and tool libraries by those ids and paths. The server lists them before the user's own and refuses to change or delete them.

## Other projects' harnesses

Each folder under `vendor/` models, in LittleWhale's terms, what one project ships: the agents of its presets or modes, the swarms that say who launches whom, the harnesses that hold the project's preset with the changes each variant makes, and a workflow to chat with each harness. They are examples of how to model a coding agent in LittleWhale, and run as they are once their agents have a model. [`agents/vendor/<project>/VENDORED.md`](../agents/vendor) records, for each project, which source line each value comes from and what LittleWhale cannot reproduce yet; `web/tests/catalog.test.mjs` checks that every item refers only to what exists and that each harness differs from its project's preset only as listed there.
