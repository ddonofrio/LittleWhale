# Every agent of Mini Coder can launch agents

In a long run a Mini Checker given one large job worked on it alone for forty minutes, its context compacted twice, while the lead waited: only the lead could launch. The maintainer decided that every agent can give a piece of its work to another, one at a time, down to two levels.

- **[Mini Coder](../../harnesses/littlewhale/mini-coder/mini-coder.json)** has `maxDepth: 2`, and Mini Scout, Mini Builder, and Mini Checker have the `subagent` tool. The [swarm](../../swarms/littlewhale/mini-coder/mini-coder.json) already says who may be launched, and it holds for all of them: any agent of the team but the lead. An agent of the second level is not offered the tool.
- **`parallelScope: "caller"`**, a new choice of [subagents](../../engine/features/subagents/README.md). Depth alone was not enough: counted per swarm, a collaborator holds the one place while it waits for its own subagent, so its launch was refused as one that waits on itself. Counted per caller, each agent runs one subagent at a time, which in the foreground is one line of agents, each waiting for the next. Raising the swarm's number would have let the lead run two at once. No preset uses it.
- **Prompts.** Each of the three says that it can launch, that the agent launched knows only its prompt, and that only the answer comes back. Whether and when is the model's choice. The three share their prompt between the levels, so the text says "when `subagent` is among your tools". Mini Scout's line on work that takes a command allows for an agent it launches.

The weighed cost: a Mini Scout or a Mini Checker, which cannot edit files, can launch a Mini Builder, which can. One list for the whole team was kept, as the lead too launches agents for what it cannot do itself.

Planners, the plan tree, what an agent leaves, and approvals already worked from parent to parent at any depth, and needed no change. Tests of the Web that knew the lead by its launch tool know it by `present`. The tests were written and not run, and the texts were not tried on a model.
