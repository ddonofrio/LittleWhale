# Workflows

Workflows that come with LittleWhale, shown in the **Workflows** view of the My Little Whale window inside a **LittleWhale** folder (one subfolder per group, such as **Little Coder**), and other projects' in a **Vendor** folder. The user's own workflows are kept in `~/.littlewhale/workflows.json`; these are predefined, read-only in the view, and can be duplicated into the user's own.

```
workflows/
  littlewhale/              LittleWhale's own workflows, one subfolder per group
    kanban/                 the teams of the Kanban boards
    little-coder/           Little Coder
    self-improvement/       Self-Improvement
    workflow-wizard/        the Workflow Wizard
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

## LittleWhale's own

- **Workflow Wizard**: the agent, swarm, harness, and workflow the Workflow Creator Wizard runs.
- **Kanban**: the teams that work the predefined Kanban boards, one workflow each, shaped User, the team's harness, and an end: Viability, Architect, Developer, Peer Review, QA, Design Review, Security Review, Documentation, and Merge, each with its swarm and harness of the same name, and their agents (the leads Viability Lead, Architect, Developer, and QA Lead, the teams of one Peer Reviewer, Design Reviewer, Security Reviewer, Technical Writer, and Merger, and the helpers Outside Researcher, Project Reader, Development Planner, QA Planner, Design Adviser, Security Adviser, Code Scout, Coder, Test Writer, and Work Checker). [`boards/littlewhale/README.md`](../boards/littlewhale/README.md) says who does what; `web/tests/catalog.test.mjs` checks what each harness changes from the LittleWhale preset, and that every board names only teams that exist.
- **Little Coder**: a coding agent for models with small context windows, with its helpers Little Scout, Little Builder, Little Checker, and Little Planner; the swarms **Little Coder** and **Little Planner**, the harnesses of the same names, and the workflows **Little Coder** and **Little Coder Plan then Code**. The user guide's [Little Coder](../docs/agents.md#little-coder) explains how they work together; `web/tests/catalog.test.mjs` checks what each harness changes from the LittleWhale preset.
- **Self-Improvement**: the workflow that improves LittleWhale itself, one small change at a time and without end: the agents Improvement Coordinator, Idea Scout, PR Checker, Idea Judge, TDD Coder, and QA Tester, and the swarm, harness, and workflow **Self-Improvement**. Beside them, the Self-Improvement board's **Product** team: the agents Product Manager, Junior Product Manager, and Technical Product Manager, and the swarm, harness, and workflow **Product**. The user guide's [Self-Improvement](../docs/self-improvement.md) explains a cycle; `web/tests/catalog.test.mjs` checks what the harness changes from the LittleWhale preset.

## Other projects' workflows

Each folder under `vendor/` models, in LittleWhale's terms, what one project ships: the agents of its presets or modes, the swarms that say who launches whom, the harnesses that hold the project's preset with the changes each variant makes, and a workflow to chat with each harness. They are examples of how to model a coding agent in LittleWhale, and run as they are once their agents have a model. [`agents/vendor/<project>/VENDORED.md`](../agents/vendor) records, for each project, which source line each value comes from and what LittleWhale cannot reproduce yet; `web/tests/catalog.test.mjs` checks that every item refers only to what exists and that each harness differs from its project's preset only as listed there.
