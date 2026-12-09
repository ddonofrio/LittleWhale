# Swarms

Swarms that come with LittleWhale, shown in the **Swarms** view of the My Little Whale window inside a **LittleWhale** folder. The user's own swarms are kept in `~/.littlewhale/swarms.json`; these are predefined, read-only in the view, and can be duplicated into the user's own.

```
swarms/
  littlewhale/        LittleWhale's own swarms
    <name>.json
```

Each file holds one item in the shape the API takes (`web/README.md`, "Saved layout"), with a fixed `id` of its own. Predefined items may refer to each other and to the prompt and tool libraries by those ids and paths. The server lists them before the user's own and refuses to change or delete them.
