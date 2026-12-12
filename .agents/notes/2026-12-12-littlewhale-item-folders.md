# LittleWhale's own items in folders

LittleWhale's predefined agents, swarms, harnesses, and workflows moved into one subfolder per group under each kind's `littlewhale/` folder: `little-coder/` and `workflow-wizard/`. Their prompts moved the same way under `prompts/littlewhale/agents/`, and the agents' prompt paths and the prompts' `source` lines followed.

[`web/builtins.mjs`](../../web/builtins.mjs) reads those subfolders: an item in `littlewhale/<group>/` shows in **LittleWhale** → its group's label (`["LittleWhale", "Little Coder"]`), after any item directly in `littlewhale/`. The views already open nested folders, as they do for Vendor's projects. Tests, `web/README.md`, the folder READMEs, `AGENTS.md`, and the user guide name the new paths.
