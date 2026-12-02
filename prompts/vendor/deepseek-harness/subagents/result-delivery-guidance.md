---
name: Subagent result delivery guidance
source: packages/subagent/subagent/src/continuation-messages.ts:90, packages/subagent/subagent/src/manager.ts:410
kind: agent
used: Appended as a final text block to a child agent's initial task message when its result is delivered to the parent (delivery other than `caller`), right after the parent's "Agent <name> sent a message:" task prompt.
---

Your final answer is delivered automatically if your parent is still online. Include the result and relevant evidence in that answer; the parent does not receive your full transcript, tool output, or reasoning. If your last action is a message to your parent, the completion notice omits your final answer; include the result and relevant evidence in that message.
