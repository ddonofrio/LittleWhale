# A launched agent is warned at each compaction, and at the third its work goes back

In the same run that led to [ten open tasks at most](2026-12-22-too-many-tasks-go-back.md), one agent worked alone for 45 minutes and was compacted at minutes 24 and 37, with a third close; its planner had `split_work` at hand in six reviews and never used it. No other agent of four trials came near a compaction: only one that is lost or overloaded gets there. The maintainer's rule: warn the agent, and its planner, at the first and the second, and at the third end it and tell its parent to launch more agents for the work.

[Smart Planner](../../engine/features/smart-planner/README.md#work-that-is-too-much-for-one-agent) has a new option, `compactionsBeforeReturn`, 3 in every preset and in LittleWhale's harnesses. The lead has nobody above it and goes on as before.

- **The warning** says how many compactions there were and that the agent may give the work back. So that this is true, no rule refuses the answer of a warned agent with tasks open, and its planner is told at the delivery that such an answer may go through.
- **The planner** reads the count at every review and may split the work right after a compaction, as the next review could come later than the next compaction.
- **The return** takes the path of `split_work`. The parts are the plan's open tasks. One task, or no plan, divides nothing, and in that run the agent had been on one task all along; then the planner is asked to divide it, in the request the orientation would have taken.

This is the one limit that ends an agent at work, set by the maintainer. It extends to nothing else: Mini Coder's agents still have no limit on calls, replies, or time.
