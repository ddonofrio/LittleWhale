# The answer to the user is always judged, and calls start a planner too

Two decisions of the maintainer after [a planner after five minutes](2026-12-22-planner-after-five-minutes.md), in [Smart Planner](../../engine/features/smart-planner/README.md):

- **An answer that goes to the user is judged whenever it comes.** Unjudged in the first five minutes, a question or an early "done" would have ended a night's work. The rule is about who the answer goes to: the person reads only that and may be away for hours, while an agent that launched another reads its answer at once and can launch again, so a subagent's answer still goes as it is until its planner starts. Talk passes without a request, as before: no tool run in this piece of work, and no question.
- **A planner starts after five minutes or more than 20 tool calls, whichever comes first.** `plannerStartsAfterCalls` is new, 20 in every preset and in Mini Coder; no limit turns either start off. Calls count for the start only: later reviews stay by time.

A delivery review may now come with no plan. Its instructions then say so, and its tools are those that write one, for when work is left. It is the planner's start and its first look, so the next review is due by the minutes from there: a review at the next step, or at the fifth minute, would ask again what was just answered.

The tests were written and not run.
