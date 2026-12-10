# Harnesses

Harnesses that come with LittleWhale, shown in the **Harnesses** view of the My Little Whale window inside a **LittleWhale** folder. The user's own harnesses are kept in `~/.littlewhale/harnesses.json`; these are predefined, read-only in the view, and can be duplicated into the user's own.

```
harnesses/
  littlewhale/        LittleWhale's own harnesses
    <name>.json
```

Each file holds one item in the shape the API takes (`web/README.md`, "Saved layout"), with a fixed `id` of its own: its name, its swarms, and `options`, a value for every engine option by feature (an option left out takes LittleWhale's value), with `agentOptions` for agents' own values. Predefined items may refer to each other and to the prompt and tool libraries by those ids and paths. The server lists them before the user's own and refuses to change or delete them.
