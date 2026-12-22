# Work that goes back is told as it stands

At its third compaction a launched agent is stopped and [its work goes back](2026-12-22-work-goes-back-after-compactions.md). With two open tasks or more the parts were those tasks, taken from the plan with no model request. In a real run the plan was seven and a half minutes old by then: the agent had retaken one picture and saved another since, its parent was told neither, and that work was going to be done again. One part still spoke to the stopped agent ("You are near the 20 m zebra"), which no fresh agent can use.

What a parent reads is now written at the moment the work goes back, for agents that start from nothing.

- **At the last compaction the planner is always asked**, once, with `give_back`, in place of the orientation. [Its job](../../engine/features/smart-planner/planner-texts.mjs) says that the plan is older than the chat, that what the chat shows done is done, and what a part has to say to stand alone.
- **`split_work` has a `done` too.** Its parts were always written in the call, but what was finished came from the plan, which right after a compaction the planner has no tool to correct. Both tools now describe `done` and `parts` in the same words.
- **What the planner says is done replaces the plan's finished tasks** in what the parent reads, as an outcome written earlier may be false by now. When it says nothing, the plan's are given.
- **When the request fails**, the parent reads the open tasks of the plan, or the brief of an agent without one, after a line that says that they may be out of date and are still to be divided.

[Smart Planner](../../engine/features/smart-planner/README.md#work-that-is-too-much-for-one-agent) describes it.
