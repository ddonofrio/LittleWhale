# What the planner thinks and does, in the journal

A planner has no session, so its work was in no agent's journal, and what it thought was kept nowhere. The [journal](../../docs/runs.md#what-the-planner-does) of a run, and of a selected agent, now has an entry for each review: why it ran, what the planner thought, what it decided, and what it told the agent. What the rules did (an answer held, a task that ended, an item left) are entries too.

- A review's record keeps `thought`, a text for each request of the review, and `reason`, why it ran in words ([smart-planner](../../engine/features/smart-planner/README.md)). The thoughts of one review are kept up to 16 000 characters. An agent's own thoughts are whole in its session and cut at 20 000 characters a text in the trace; a record is written to both, so one bound below that serves both. A planner whose answer was cut by the output limit leaves its thoughts too. What a planner is sent and decides did not change.
- [`planner-acts.js`](../../web/public/planner-acts.js) puts together the records that say one thing: a review, the tasks it marked, and the message that followed. The whole run's journal gets them with the plan, as they come, so that it needs no trace; a selected agent's journal takes them from its trace, which it has.
- A look that changed nothing is one line, and several in a row about one agent are one line with their number. Mini Coder's chat shows none of this.
- The planners' entries stand among the messages and the [pictures the agents saw](2026-12-22-pictures-agents-see.md): one of them ends a strip of pictures as a message does, so a strip never moves past an entry already drawn.
- A review's record that lacks what its entry is drawn from shows the record's own line, and a record with no line shows nothing, so one record never stops the journal from being drawn.

The trace view shows the thoughts under the review's line.
