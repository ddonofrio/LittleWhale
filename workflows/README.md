# Workflows

Workflows that come with LittleWhale, shown in the **Workflows** view of the My Little Whale window inside a **LittleWhale** folder (one subfolder per group, such as **Little Coder**), and other projects' in a **Vendor** folder. The user's own workflows are kept in `~/.littlewhale/workflows.json`; these are predefined, read-only in the view, and can be duplicated into the user's own.

```
workflows/
  littlewhale/              LittleWhale's own workflows, one subfolder per group
    kanban/                 the teams of the Kanban boards
    little-coder/           Little Coder
    self-improvement/       the Self-Improvement board's Product team
    training/               the three roles Agent training calls
    workflow-wizard/        the Workflow Wizard
      <name>.json
  vendor/                   other projects' workflows, as each project defines them by default
    deepseek-harness/       DeepSeek Harness (MIT)
    kilo/                   Kilo Code (MIT)
    unsloth-studio/         Unsloth Studio (AGPL-3.0)
      <name>.json
      LICENSE               the project's license (LICENSE.AGPL-3.0 for Unsloth Studio)
      VENDORED.md           where each value comes from
```

Each file holds one item in the shape the API takes (`web/README.md`, "Saved layout"), with a fixed `id` of its own. Predefined items may refer to each other and to the prompt and tool libraries by those ids and paths. The server lists them before the user's own and refuses to change or delete them.

The **Workflow Wizard** workflow is the one the Workflow Creator Wizard launches: the user and the Workflow Wizard harness, with an arrow each way. Its runs show on the desktop like any other run.

## LittleWhale's own

- **Workflow Wizard**: the agent, swarm, harness, and workflow the Workflow Creator Wizard runs.
- **Kanban**: the teams that work the predefined Kanban boards, one workflow each, shaped User, the team's harness, and an end: Viability, Architect, Developer, Peer Review, QA, Design Review, Security Review, Documentation, and Merge, each with its swarm and harness of the same name, and their agents (the leads Viability Lead, Architect, Developer, and QA Lead, the teams of one Peer Reviewer, Design Reviewer, Security Reviewer, Technical Writer, and Merger, and the collaborators Problem Checker, Intent Checker, Value Checker, Project Reader, Development Planner, QA Planner, Design Adviser, Security Adviser, Code Scout, Coder, Test Writer, and Work Checker). [`boards/littlewhale/README.md`](../boards/littlewhale/README.md) says who does what; `web/tests/catalog.test.mjs` checks what each harness changes from the LittleWhale preset, and that every board names only teams that exist.
- **Little Coder**: a coding agent for models with small context windows, with its collaborators Little Scout, Little Builder, Little Checker, and Little Planner; the swarms **Little Coder** and **Little Planner**, the harnesses of the same names, and the workflows **Little Coder** and **Little Coder Plan then Code**. The user guide's [Little Coder](../docs/agents.md#little-coder) explains how they work together; `web/tests/catalog.test.mjs` checks what each harness changes from the LittleWhale preset.
- **Self-Improvement**: the **Product** team of the Self-Improvement board, which proposes the stories the board's other teams (Kanban) build on LittleWhale's own code: the agents Product Manager, Junior Product Manager, and Technical Product Manager, with the Kanban teams' Work Checker, and the swarm, harness, and workflow **Product**. [`boards/littlewhale/README.md`](../boards/littlewhale/README.md) says who does what, and the user guide's [Self-Improvement](../docs/self-improvement.md) what the board does; `web/tests/catalog.test.mjs` checks what the harness changes from the LittleWhale preset.
- **Training**: the three roles [Agent training](../docs/agent-training.md) calls, each an agent with its swarm, harness, and workflow of the same name (User, the role, End): the **Matter Lister**, which lists the matters of the reference's work on a problem; the **Judge**, which classes an output against those matters; and the **Adjuster**, which edits the trained agent's version. Each answers through structured output and reads only its own folder; the Adjuster writes only in `version/`. [`web/training-roles.mjs`](../web/training-roles.mjs) gives their schemas and messages; their prompts are in [`prompts/littlewhale/agents/training`](../prompts/littlewhale/agents/training). A training runs them on the models chosen for it.

## Other projects' workflows

Each folder under `vendor/` models, in LittleWhale's terms, what one project ships: the agents of its presets or modes, the swarms that say who launches whom, the harnesses that hold the project's preset with the changes each variant makes, and a workflow to chat with each harness. They are examples of how to model a coding agent in LittleWhale, and run as they are once their agents have a model. Each project's own `VENDORED.md` ([DeepSeek Harness](vendor/deepseek-harness/VENDORED.md), [Kilo Code](vendor/kilo/VENDORED.md), [Unsloth Studio](vendor/unsloth-studio/VENDORED.md)) names its license and leads to [`agents/vendor/<project>/VENDORED.md`](../agents/vendor), which records, for each project, which source line each value comes from and what LittleWhale cannot reproduce yet; `web/tests/catalog.test.mjs` checks that every item refers only to what exists and that each harness differs from its project's preset only as listed there.

## Adding one

A workflow of LittleWhale's own is designed by [the maxims LittleWhale is built by](../docs/maxims.md): read them before you write one.

1. Write the workflow as a JSON file in `littlewhale/<group>/`, in the shape the API takes (`web/README.md`, "Saved layout"). A new group is a new subfolder, shown as a folder of its own; another project's workflow goes in `vendor/<project>/`. A new project's folder holds its license and a `VENDORED.md`, as the others do, and the project needs an agent, a swarm, a harness, and a workflow, each in its kind's `vendor/<project>/`: the catalog test "each project has agents, swarms, harnesses, and workflows" lists the projects by name, so add it there too.
2. Give it a fixed id of its own: 36 characters of lowercase hexadecimal digits and hyphens, or the server leaves the file out. LittleWhale's own take a prefix per group and kind, such as `1e0a0230-0000-4000-8000-0000000000NN` for the Kanban teams' workflows, numbered from 1 ([`boards/littlewhale/README.md`](../boards/littlewhale/README.md#ids)); no other predefined item may have it.
3. Run `node --test web/tests/catalog.test.mjs`. It checks that the id and the name are unique (the name within its folder), that every harness it names exists, and that it keeps its arrows as saved. A Kanban board's team is checked further, as [`boards/littlewhale/README.md`](../boards/littlewhale/README.md#the-teams) says.
4. Describe it in the user guide's [Predefined workflows](../docs/workflows.md#predefined-workflows), and, for a new group, in this README's tree.
