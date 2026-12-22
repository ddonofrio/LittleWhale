# Short work starts no planner

Every agent that did any work had its planner called at least once, and at each step until it had tasks: a subagent with one question paid for reviews it did not need. The new option `firstReviewStep` of [smart-planner](../../engine/features/smart-planner/README.md), 4 in every preset and in Mini Coder, says before which step of a piece of work the planner first looks. An agent that answers after one or two steps of tool calls is not reviewed on the way; after a third, the planner looks before its next request. At 1 it works as before.

A step is one request of the agent's model that ends in tool calls or an answer. A piece of work goes from the request that starts it to the delivery of its answer, which the plan tree already recorded: the first request, and the first after a delivery, starts one.

Who judges the answer of short work is the one who asked for it, if they are there to read it. The agent that launched a subagent reads its answer and may launch again, so that answer goes as it is, with no planner request. Nobody reads an answer to the user during an unattended run, so the planner still judges it from the first step on, when the agent ran a tool in this piece of work or asks something. Without this, an agent that said "done" after one call would have ended a night's work.

An answer to the user that was only talk now closes the work in hand too, and gives the items left before it, which used to stay in the list. A reply that the output limit cut after work is still no answer, whatever the step.
