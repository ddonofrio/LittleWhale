---
name: subagent tool
source: tools/littlewhale/agents/subagent.json
kind: tool
used: Sent as the description of the `subagent` tool. Given to an agent of a swarm that lets agents launch subagents, while the agent is above the harness's delegation depth. task_id appears when finished subagents may be continued; model when the caller may pick a subagent's model; background when the caller chooses how the answer comes back; output_schema when an agent it may launch has structured_output.
---

Launch another agent of your swarm as a subagent to carry out a self-contained task, and get its answer. The subagent starts with its own instructions and tools and does not see this conversation, so the prompt must say everything it needs: the goal, the files or facts involved, and what to report back. Launch a subagent for work that is separate from yours and can be described in full; do small or tightly linked steps yourself.

Your swarm limits how many subagents run at the same time and how many it launches in all; a launch past a limit is refused with the reason. A subagent that stopped with an error can be continued: call this tool again with its task_id and a prompt saying how to recover.

The harness appends the agents you can launch here, one per line: `- <agent>: <what it does>`.

## Parameters

- description: A short (3-5 word) description of the task, for display.
- prompt: The complete, self-contained task for the subagent, with everything it needs to know.
- agent: The agent to launch, one of those listed in this tool's description.
- name: Optional name for the subagent, unique among the agents of this run: lower-case letters, digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved. Omitted names are the agent and a number, such as coder-1.
- task_id: The name of a subagent you launched before, to continue its conversation with this prompt instead of launching a new one.
- model: A model id from list_subagent_models to run the subagent on instead of its agent's own model.
- background: true to return at once and receive the answer later as a message; false or omitted to wait for the answer.
- output_schema: A JSON Schema the subagent's answer must follow; it then answers through structured_output.
