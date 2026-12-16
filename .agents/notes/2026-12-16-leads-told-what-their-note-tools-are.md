# Three leads are told what their note tools are, and who does the work

A lead of a board's team holds two kinds of tool: three that keep notes (`todo_write`, `memory_write`, `memory_read`) and one that calls its team (`subagent`). On a small model, the runs of two leads showed them taking the note tools for tools that do the work. The Developer, with a test to write, wrote its progress to memory thirty-six times in one call, and in later calls of the same ticket read its memory or rewrote its list up to forty times, the whole call, before a twelfth call sent the work to the Coder. The QA Lead, meaning to list the project's files, read its memory thirty-seven times and ended without a verdict. The engine's note that a result will not change came every third time and moved neither. In a training of the Developer on that model, the version that first raised its measure (nearness to the reference from about one tenth to about one third) had added one paragraph to its prompt: that it has no tool that reads, writes or runs anything in the project, that its note tools keep notes only, and which collaborator does each kind of work, by the name it is launched with.

That paragraph is true of the lead whatever model runs it, so it now stands in the prompts themselves:

- [`developer.md`](../../prompts/littlewhale/agents/kanban/developer.md), at the head of "How you work": the paragraph, naming the Coder, Code Scout and Work Checker as `"agent": "coder"`, `"code-scout"` and `"work-checker"`; and the list of steps is written "once at the start and once after each step is done" in place of "keep them current", which a small model read as writing it again and again.
- [`qa-lead.md`](../../prompts/littlewhale/agents/kanban/qa-lead.md), at the head of "How you work": the same for a team that opens pages, naming the Test Writer and the Work Checker; the criteria are written "once now and once after each criterion is answered".
- [`viability-lead.md`](../../prompts/littlewhale/agents/kanban/viability-lead.md), at the head of "A story to review": the same, naming its three checkers. Its runs were not read for this; it holds the same four tools.

The Architect's prompt is unchanged: its runs on the same model show one call that asks its collaborators in turn, and a training of it was under way.

[`web/tests/team-prompts.test.mjs`](../../web/tests/team-prompts.test.mjs) keeps three things: a lead names a collaborator to launch only by the name its swarm launches it with (`agentCode` of its name); a lead that says its tools keep notes only holds exactly those note tools and the tool that calls its team, and names every collaborator it can launch in that paragraph; and no lead is told to keep its list current. The second caught the Developer's paragraph without its Work Checker.

A training of the Developer, the QA or the Viability team made before this change no longer applies: its place's texts changed.
